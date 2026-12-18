/**
 * Port Qualtrics .qsf exports to archived-survey JSON. See ../SKILL.md.
 *
 *   bun .claude/skills/port-qualtrics/scripts/qsf.ts inspect <file.qsf>
 *   bun .claude/skills/port-qualtrics/scripts/qsf.ts extract <survey.port.json> [--out <file>]
 *   bun .claude/skills/port-qualtrics/scripts/qsf.ts paths <survey.json> [--runs <n>]
 *   bun .claude/skills/port-qualtrics/scripts/qsf.ts captures <survey.json> <folder>
 *
 * Exports can hold participant data. This script never prints text that matched a privacy rule,
 * only where it was found.
 */

import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import {
    type Answer,
    applyOption,
    newSession,
    type Page,
    pipeText,
    relocate,
    resolvePages,
    type Session,
    visibleChoices,
} from "#lib/exp/qualtrics/v1/flow.ts";
import type {
    Behavior,
    Block,
    Choice,
    Comparison,
    Control,
    FlowNode,
    Logic,
    Order,
    Question,
    QuestionType,
    Survey,
    Validation,
} from "#lib/exp/qualtrics/v1/Survey.ts";

// Parsed .qsf JSON, which Qualtrics does not document.
type Raw = any;

interface PortConfig {
    id: string;
    source: string; // Path to the .qsf, relative to this file
    title?: string;
    controls?: Control[];
    headerScript?: string; // How the header script was ported. Required if there is one.
    dropFlow?: Record<string, string>; // Flow ID → reason
    replace?: { pattern: string; with: string; reason: string }[];
    forbid?: string[]; // Regexes that must not match the output
    allow?: string[]; // Exact matches of `forbid` that are fine
    messages?: Record<string, string>; // "<messageID>/<subMessageID>" → text
    behaviors?: Record<string, (Behavior & { fromJs?: Record<string, string> }) | { ignore: string }>;
}

const ALWAYS_FORBIDDEN = ["[?&]cc=[A-Z0-9]+", "experiment_id=\\d+", "<script", "\\son[a-z]+\\s*="];

const QUESTION_TYPES: Record<string, QuestionType> = {
    "DB/TB": "text",
    "MC/SAVR": "radio",
    "MC/MAVR": "checkbox",
    "TE/SL": "short-text",
    "TE/FORM": "form",
    "Matrix/Likert": "likert-matrix",
    "Matrix/TE": "text-matrix",
    "Slider/HSLIDER": "slider",
    "CS/HSLIDER": "constant-sum",
    "Timing/D": "timing",
};

const COMPARISONS: Comparison[] = [
    "EqualTo",
    "NotEqualTo",
    "Empty",
    "NotEmpty",
    "MatchesRegex",
    "LessThan",
    "LessThanOrEqual",
    "GreaterThan",
    "GreaterThanOrEqual",
];

const CONFIG_KEYS = [
    "TextPosition",
    "CSSliderMin",
    "CSSliderMax",
    "GridLines",
    "SnapToGrid",
    "NumDecimals",
    "ShowValue",
    "CustomStart",
    "SliderStartPositions",
    "NotApplicable",
    "ChoiceColumnWidth",
    "ChoiceColumnWidthPixels",
    "RepeatHeaders",
    "WhiteSpace",
    "InputWidth",
    "InputHeight",
    "MinSeconds",
    "MaxSeconds",
    "Seconds",
    "CountDirection",
];

// ---------------------------------------------------------------------------------------------
// Reading .qsf

interface Source {
    options: Raw;
    flow: Raw;
    blocks: Raw[]; // Without Trash
    questions: Map<string, Raw>; // Only those in `blocks`
    trashed: number;
    name: string;
}

function readSource(path: string): Source {
    const qsf: Raw = JSON.parse(readFileSync(path, "utf8"));
    const elements: Raw[] = qsf.SurveyElements;
    const payload = (kind: string): Raw => elements.find((e) => e.Element === kind)?.Payload;
    const allBlocks: Raw[] = Object.values(payload("BL"));
    const blocks = allBlocks.filter((block) => block.Type !== "Trash");
    const live = new Set(
        blocks.flatMap((block) => (block.BlockElements ?? []).map((e: Raw) => e.QuestionID)),
    );
    const all: Raw[] = elements.filter((e) => e.Element === "SQ").map((e) => e.Payload);
    const questions = new Map<string, Raw>(
        all.filter((q) => live.has(q.QuestionID)).map((q) => [q.QuestionID, q]),
    );
    return {
        options: payload("SO"),
        flow: payload("FL"),
        blocks,
        questions,
        trashed: all.length - questions.size,
        name: qsf.SurveyEntry?.SurveyName ?? "",
    };
}

/** Qualtrics stores ID-keyed collections as either an object or an array. */
function entries(collection: Raw): [string, Raw][] {
    return collection ? Object.entries(collection) : [];
}

/** Text for comparing wording: no tags, whitespace, or differences in how characters are encoded. */
function wording(html: string): string {
    const named: Record<string, string> = {
        nbsp: "", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'",
        rsquo: "\u2019", lsquo: "\u2018", rdquo: "\u201d", ldquo: "\u201c",
    };
    return html
        .replace(/<[^>]+>/g, "")
        .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
        .replace(/&(\w+);/g, (entity, name) => named[name] ?? entity)
        .replace(/\s+/g, "");
}

// ---------------------------------------------------------------------------------------------
// Converting

class Converter {
    readonly errors: string[] = [];
    readonly warnings: string[] = [];
    readonly appliedRules = new Set<object>();
    readonly #config: PortConfig;

    constructor(config: PortConfig) {
        this.#config = config;
    }

    logic(raw: Raw, where: string): Logic {
        // { 0: { 0: expr, 1: expr, Type: "If" }, 1: { …, Type: "OrIf" | "AndIf" }, Type }
        const sets = entries(raw).filter(([key]) => /^\d+$/.test(key)).map(([, set]) => set);
        return this.#join(
            sets.map((set) => ({
                joiner: /^And/i.test(set.Type ?? "") ? "and" : "or",
                term: this.#join(
                    entries(set).filter(([key]) => /^\d+$/.test(key)).map(([, expression]) => ({
                        // "Conjuction" is Qualtrics' spelling.
                        joiner: /^and$/i.test(expression.Conjuction ?? expression.Conjunction ?? "")
                            ? "and"
                            : "or",
                        term: this.#expression(expression, where),
                    })),
                    where,
                ),
            })),
            where,
        );
    }

    #join(parts: { joiner: string; term: Logic }[], where: string): Logic {
        if (parts.length === 0) {
            this.errors.push(`${where}: empty condition`);
            return { kind: "const", value: false };
        }
        if (parts.length === 1) return parts[0].term;
        const joiners = new Set(parts.slice(1).map((part) => part.joiner));
        if (joiners.size > 1) {
            this.errors.push(`${where}: mixes And and Or in one group; order of evaluation unclear`);
        }
        return {
            kind: joiners.has("and") ? "and" : "or",
            terms: parts.map((part) => part.term),
        };
    }

    #expression(raw: Raw, where: string): Logic {
        const unsupported = (): Logic => {
            this.errors.push(`${where}: unsupported condition ${raw.LogicType}/${raw.Operator}`);
            return { kind: "const", value: false };
        };
        if (raw.LogicType === "BooleanValue") {
            return { kind: "const", value: raw.Value === "True" };
        }
        if (raw.LogicType === "Quota") {
            // The archive has no quotas, so every treatment stays open.
            if (raw.Operator !== "QuotaNotMet") return unsupported();
            return { kind: "const", value: true };
        }
        const op: Comparison = raw.Operator;
        const value = String(raw.RightOperand ?? "");
        if (raw.LogicType === "EmbeddedField") {
            if (!COMPARISONS.includes(op)) return unsupported();
            return { kind: "field", field: raw.LeftOperand, op, value };
        }
        if (raw.LogicType === "Question") {
            const choice = raw.LeftOperand?.match(/^q:\/\/(QID\d+)\/SelectableChoice\/(\w+)$/);
            if (choice && (raw.Operator === "Selected" || raw.Operator === "NotSelected")) {
                return {
                    kind: "choice",
                    qid: choice[1],
                    choiceId: choice[2],
                    selected: raw.Operator === "Selected",
                };
            }
            const entry = raw.LeftOperand?.match(
                /^q:\/\/(QID\d+)\/Choice(?:Text|Numeric)EntryValue(?:\/(.+))?$/,
            );
            if (entry && COMPARISONS.includes(op)) {
                return { kind: "value", qid: entry[1], key: entry[2] ?? "TEXT", op, value };
            }
        }
        return unsupported();
    }

    order(ids: string[], randomization: Raw, where: string): Order {
        const type = typeof randomization === "string" ? randomization : randomization?.Type;
        if (!type || type === "None") return { slots: ids, shuffle: [] };
        if (type === "All") return { slots: ids.map(() => null), shuffle: ids };
        if (type === "Advanced") return this.advancedOrder(ids, randomization.Advanced, where);
        this.errors.push(`${where}: unsupported randomization ${type}`);
        return { slots: ids, shuffle: [] };
    }

    advancedOrder(ids: string[], advanced: Raw, where: string): Order {
        const slots = (advanced?.FixedOrder ?? []).map((id: Raw) =>
            id === "{~Randomized~}" ? null : String(id)
        );
        const shuffle = (advanced?.RandomizeAll ?? []).map(String);
        const listed = [...slots.filter((id: string | null) => id !== null), ...shuffle].sort();
        if (
            advanced?.RandomSubSet?.length || advanced?.Undisplayed?.length
            || JSON.stringify(listed) !== JSON.stringify([...ids].sort())
            || slots.filter((id: string | null) => id === null).length !== shuffle.length
        ) {
            this.errors.push(`${where}: unsupported advanced randomization`);
            return { slots: ids, shuffle: [] };
        }
        return { slots, shuffle };
    }

    validation(raw: Raw, where: string): Validation {
        const settings = raw?.Settings ?? {};
        const validation: Validation = { required: settings.ForceResponse === "ON" };
        switch (settings.Type ?? "None") {
            case "None": // Qualtrics keeps stale CustomValidation here; it is not enforced.
                break;
            case "MinChar":
                validation.minChars = Number(settings.MinChars);
                break;
            case "ChoicesTotal":
                validation.total = Number(settings.ChoiceTotal);
                break;
            case "ContentType": {
                const number = settings.ValidNumber;
                if (settings.ContentType !== "ValidNumber" || !number) {
                    this.errors.push(`${where}: unsupported content type ${settings.ContentType}`);
                    break;
                }
                const bound = (value: Raw) => value === "" || value == null ? undefined : Number(value);
                validation.number = {
                    min: bound(number.Min),
                    max: bound(number.Max),
                    decimals: bound(number.NumDecimals),
                };
                break;
            }
            case "CustomValidation": {
                const custom = settings.CustomValidation;
                validation.custom = this.logic(custom?.Logic, `${where} validation`);
                const key = `${custom?.Message?.messageID}/${custom?.Message?.subMessageID}`;
                validation.message = this.#config.messages?.[key];
                if (validation.message === undefined) {
                    this.warnings.push(
                        `${where}: error message "${custom?.Message?.description}" is not in the `
                            + `export. Add its text to messages["${key}"].`,
                    );
                }
                break;
            }
            default:
                this.errors.push(`${where}: unsupported validation ${settings.Type}`);
        }
        return validation;
    }

    html(raw: Raw): string {
        let html = String(raw ?? "");
        for (const rule of this.#config.replace ?? []) {
            const replaced = html.replace(new RegExp(rule.pattern, "g"), rule.with);
            if (replaced !== html) this.appliedRules.add(rule);
            html = replaced;
        }
        return html;
    }

    choices(collection: Raw, order: Raw, where: string): Choice[] {
        const byId = new Map(entries(collection));
        const ids: string[] = (order ?? [...byId.keys()]).map(String);
        return ids.flatMap((id) => {
            const raw = byId.get(id);
            if (!raw) {
                this.errors.push(`${where}: choice ${id} is in the order but not defined`);
                return [];
            }
            return [{
                id,
                html: this.html(raw.Display),
                when: raw.DisplayLogic ? this.logic(raw.DisplayLogic, `${where}/${id}`) : undefined,
                textEntry: raw.TextEntry ? true : undefined,
                numeric: raw.TextEntryValidation === "ValidNumber" ? true : undefined,
            }];
        });
    }

    behavior(raw: Raw, where: string): Behavior | undefined {
        const script: string = raw.QuestionJS || "";
        const entry = this.#config.behaviors?.[raw.QuestionID];
        if (!script) {
            if (entry) this.errors.push(`${where}: behavior configured, but it has no script`);
            return undefined;
        }
        if (!entry) {
            this.errors.push(`${where}: has custom JavaScript with no entry in "behaviors"`);
            return undefined;
        }
        if ("ignore" in entry) return undefined;
        const { fromJs, ...behavior } = entry as Behavior & { fromJs?: Record<string, string> };
        for (const [prop, pattern] of Object.entries(fromJs ?? {})) {
            const match = script.match(new RegExp(pattern));
            if (match?.[1] === undefined) {
                this.errors.push(`${where}: fromJs.${prop} did not match the script`);
            } else behavior[prop] = this.html(match[1].trim());
        }
        return behavior;
    }

    question(raw: Raw): Question {
        const where = raw.QuestionID;
        const type = QUESTION_TYPES[`${raw.QuestionType}/${raw.Selector}`];
        if (!type) {
            this.errors.push(`${where}: unsupported type ${raw.QuestionType}/${raw.Selector}`);
        }
        const unsafe = raw.QuestionText_Unsafe;
        if (unsafe !== undefined && wording(unsafe) !== wording(raw.QuestionText)) {
            this.warnings.push(
                `${where}: QuestionText and QuestionText_Unsafe are worded differently. `
                    + `Using QuestionText; compare with the captured page.`,
            );
        }
        const choices = type === "timing"
            ? []
            : this.choices(raw.Choices, raw.ChoiceOrder, where);
        const config = Object.fromEntries(
            CONFIG_KEYS.filter((key) => raw.Configuration?.[key] !== undefined)
                .map((key) => [key, raw.Configuration[key]]),
        );
        return {
            id: raw.QuestionID,
            tag: raw.DataExportTag,
            type,
            html: this.html(raw.QuestionText),
            choices,
            order: this.order(choices.map((choice) => choice.id), raw.Randomization, where),
            columns: raw.QuestionType === "Matrix"
                ? this.choices(raw.Answers, raw.AnswerOrder, `${where} columns`)
                : [],
            labels: entries(raw.Labels).map(([, label]) => this.html(label.Display)),
            config,
            defaultText: raw.DefaultChoices?.TEXT?.Text,
            when: raw.DisplayLogic ? this.logic(raw.DisplayLogic, where) : undefined,
            validation: this.validation(raw.Validation, where),
            behavior: this.behavior(raw, where),
        };
    }

    block(raw: Raw): Block {
        const pages: string[][] = [[]];
        for (const element of raw.BlockElements ?? []) {
            if (element.Type === "Question") pages.at(-1)!.push(element.QuestionID);
            else if (element.Type === "Page Break") pages.push([]);
            else this.errors.push(`${raw.ID}: unsupported block element ${element.Type}`);
        }
        const filled = pages.filter((page) => page.length > 0);
        const mode = raw.Options?.RandomizeQuestions;
        if (!mode || mode === "false") return { id: raw.ID, pages: filled };
        if (mode !== "Advanced") {
            this.errors.push(`${raw.ID}: unsupported question randomization ${mode}`);
            return { id: raw.ID, pages: filled };
        }
        const advanced = raw.Options.Randomization?.Advanced;
        const perPage = Number(advanced?.QuestionsPerPage ?? 0);
        if (perPage === 0 && filled.length > 1) {
            this.errors.push(`${raw.ID}: randomized block with page breaks but no questions per page`);
        }
        return {
            id: raw.ID,
            pages: filled,
            order: this.advancedOrder(filled.flat(), advanced, raw.ID),
            perPage,
        };
    }

    flow(raw: Raw): FlowNode[] {
        return (raw.Flow ?? []).flatMap((node: Raw): FlowNode[] => {
            const id: string = node.FlowID;
            if (this.#config.dropFlow?.[id]) return [];
            switch (node.Type) {
                case "Block":
                case "Standard":
                    return [{ kind: "block", id, blockId: node.ID }];
                case "EmbeddedData":
                    return [{
                        kind: "set",
                        id,
                        fields: node.EmbeddedData.map((field: Raw) => ({
                            name: field.Field,
                            value: field.Type === "Custom" ? String(field.Value ?? "") : undefined,
                        })),
                    }];
                case "Branch":
                    return [{
                        kind: "branch",
                        id,
                        when: this.logic(node.BranchLogic, id),
                        children: this.flow(node),
                    }];
                case "BlockRandomizer":
                    return [{
                        kind: "randomizer",
                        id,
                        pick: Number(node.SubSet),
                        children: this.flow(node),
                    }];
                case "Group":
                    return [{ kind: "group", id, children: this.flow(node) }];
                case "EndSurvey":
                    return [this.#end(node)];
                default:
                    this.errors.push(`${id}: unsupported flow element ${node.Type}`);
                    return [];
            }
        });
    }

    #end(node: Raw): FlowNode {
        const options = node.Options ?? {};
        // Keep the host only: completion links carry live codes.
        const url = options.SurveyTermination === "Redirect" ? options.EOSRedirectURL : undefined;
        const key = options.SurveyTermination === "DisplayMessage" ? options.EOSMessage : undefined;
        const message = key ? this.#config.messages?.[key] : undefined;
        if (key && message === undefined) {
            this.warnings.push(
                `${node.FlowID}: end-of-survey message is not in the export. `
                    + `Add its text to messages["${key}"].`,
            );
        }
        return {
            kind: "end",
            id: node.FlowID,
            message,
            redirectHost: url ? new URL(url).host : undefined,
        };
    }
}

function* walkFlow(nodes: FlowNode[]): Generator<FlowNode> {
    for (const node of nodes) {
        yield node;
        if ("children" in node) yield* walkFlow(node.children);
    }
}

function checkControls(survey: Survey, errors: string[]): void {
    const nodes = new Map([...walkFlow(survey.flow)].map((node) => [node.id, node]));
    for (const control of survey.controls) {
        for (const option of control.options) {
            for (const [id, children] of Object.entries(option.picks ?? {})) {
                const node = nodes.get(id);
                const valid = node?.kind === "randomizer" && children.length === node.pick
                    && children.every((child) => node.children.some((c) => c.id === child));
                if (!valid) {
                    errors.push(`control ${control.id}, "${option.label}": picks.${id} is invalid`);
                }
            }
        }
    }
}

function checkForbidden(survey: Survey, config: PortConfig, errors: string[]): void {
    const rules = [...ALWAYS_FORBIDDEN, ...(config.forbid ?? [])].map((r) => new RegExp(r, "gi"));
    const allowed = new Set(config.allow ?? []);
    const visit = (value: unknown, path: string) => {
        if (typeof value === "string") {
            for (const rule of rules) {
                const count = (value.match(rule) ?? []).filter((m) => !allowed.has(m)).length;
                if (count > 0) errors.push(`${path}: ${count} match(es) for forbidden /${rule.source}/`);
            }
        } else if (value && typeof value === "object") {
            for (const [key, child] of Object.entries(value)) visit(child, `${path}.${key}`);
        }
    };
    visit(survey, survey.id);
}

function extract(configPath: string, outPath?: string): void {
    const config: PortConfig = JSON.parse(readFileSync(configPath, "utf8"));
    const source = readSource(resolve(dirname(configPath), config.source));
    const converter = new Converter(config);
    const { errors, warnings } = converter;

    const flow = converter.flow(source.flow);
    const used = new Set([...walkFlow(flow)].flatMap((n) => n.kind === "block" ? [n.blockId] : []));
    const blocks = source.blocks.filter((block) => used.has(block.ID)).map((b) => converter.block(b));
    const questions = blocks.flatMap((block) => block.pages.flat())
        .map((id) => converter.question(source.questions.get(id)));

    const { options } = source;
    if (options.Header?.trim() && !config.headerScript) {
        errors.push('Survey has a header script; explain how it is ported in "headerScript"');
    }
    if (options.Footer?.trim()) errors.push("Survey has a footer; not supported");
    for (const rule of config.replace ?? []) {
        if (!converter.appliedRules.has(rule)) {
            errors.push(`replace: /${rule.pattern}/ matches nothing`);
        }
    }

    const survey: Survey = {
        id: config.id,
        title: config.title ?? source.name,
        skin: options.Skin?.templateId ?? "",
        css: options.CustomStyles?.customCSS ?? "",
        nextLabel: options.NextButton?.trim() ?? "", // Empty: Qualtrics' default
        controls: config.controls ?? [],
        blocks: Object.fromEntries(blocks.map((block) => [block.id, block])),
        questions: Object.fromEntries(questions.map((question) => [question.id, question])),
        flow,
    };
    // The last node may be missing; then the survey-wide ending applies.
    if (flow.at(-1)?.kind !== "end") {
        const url = options.SurveyTermination === "Redirect" ? options.EOSRedirectURL : undefined;
        flow.push({ kind: "end", id: "default", redirectHost: url ? new URL(url).host : undefined });
    }
    checkControls(survey, errors);
    checkForbidden(survey, config, errors);

    for (const warning of warnings) console.warn(`warning  ${warning}`);
    for (const error of errors) console.error(`error    ${error}`);
    if (errors.length > 0) {
        console.error(`\n${errors.length} error(s). Nothing written.`);
        process.exit(1);
    }
    const out = outPath ?? join(dirname(configPath), `${config.id}.json`);
    writeFileSync(out, `${JSON.stringify(survey, null, 4)}\n`);
    console.log(`Wrote ${out}: ${blocks.length} blocks, ${questions.length} questions`);
}

// ---------------------------------------------------------------------------------------------
// Inspecting

function inspect(path: string): void {
    const source = readSource(path);
    const { options, questions } = source;
    const list = [...questions.values()];
    const count = (items: string[]) => {
        const counts = new Map<string, number>();
        for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
        return [...counts].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ×${n}`).join(", ");
    };
    console.log(`${source.name}\n  ${questions.size} live questions, ${source.trashed} in Trash`);
    console.log(`  Types: ${count(list.map((q) => `${q.QuestionType}/${q.Selector}`))}`);
    console.log(
        `  Skin ${options.Skin?.templateId}, CSS ${options.CustomStyles?.customCSS?.length ?? 0} `
            + `chars, header ${options.Header?.length ?? 0} chars, footer ${options.Footer?.length ?? 0}`,
    );

    console.log("\nCustom JavaScript (questions whose scripts differ only in numbers are grouped)");
    const groups = new Map<string, string[]>();
    for (const q of list.filter((q) => q.QuestionJS)) {
        const shape = q.QuestionJS.replace(/\d+/g, "#");
        const hash = createHash("sha1").update(shape).digest("hex").slice(0, 8);
        groups.set(hash, [...(groups.get(hash) ?? []), q.QuestionID]);
    }
    for (const [hash, ids] of groups) console.log(`  ${hash}  ${ids.join(", ")}`);

    console.log("\nFlow (IDs for controls and dropFlow)");
    const print = (node: Raw, depth: number) => {
        const block = source.blocks.find((b) => b.ID === node.ID)?.Description;
        const fields = (node.EmbeddedData ?? []).filter((f: Raw) => f.Type === "Custom")
            .map((f: Raw) => `${f.Field}=${String(f.Value).slice(0, 30)}`).join(", ");
        const pick = node.SubSet ? `pick ${node.SubSet} of ${node.Flow?.length}` : "";
        const detail = [block, node.Description, pick, fields].filter(Boolean).join(" | ");
        console.log(`${"  ".repeat(depth + 1)}${node.FlowID} ${node.Type} ${detail}`);
        for (const child of node.Flow ?? []) print(child, depth + 1);
    };
    for (const node of source.flow.Flow) print(node, 0);

    console.log("\nCheck for private data (contents not shown)");
    const long = (node: Raw, where: string) => {
        if (!node || typeof node !== "object") return;
        if (typeof node.RightOperand === "string" && node.RightOperand.length > 100) {
            console.log(`  ${where}: ${node.RightOperand.length}-character condition value`);
        }
        for (const child of Object.values(node)) {
            long(child, (node.FlowID ?? node.QuestionID) || where);
        }
    };
    long(source.flow, "flow");
    for (const q of list) {
        long(q, q.QuestionID);
        const text = `${q.QuestionText} ${q.QuestionJS ?? ""}`;
        if (/[\w.]+@[\w.]+\.\w+/.test(text)) console.log(`  ${q.QuestionID}: e-mail address`);
        if (/<code|\bcode\b/i.test(q.QuestionText)) console.log(`  ${q.QuestionID}: mentions a code`);
    }
}

// ---------------------------------------------------------------------------------------------
// Checking

function readSurvey(path: string): Survey {
    return JSON.parse(readFileSync(path, "utf8")) as Survey;
}

const pickOne = <T>(items: T[]): T => items[Math.floor(Math.random() * items.length)];

function randomAnswer(question: Question, page: Page, session: Session): Answer {
    const choices = visibleChoices(question, page, session);
    if (question.type === "radio") return { selected: [pickOne(choices).id] };
    if (question.type === "checkbox") {
        return { selected: choices.filter(() => Math.random() < 0.5).map((choice) => choice.id) };
    }
    const keys = ["TEXT", ...choices.map((choice) => choice.id)];
    return { values: Object.fromEntries(keys.map((key) => [key, "1"])) };
}

/** Walk the survey many times with random answers, switching controls along the way. */
function paths(surveyPath: string, runs: number): void {
    const survey = readSurvey(surveyPath);
    const seen = new Set<string>();
    const ends = new Set<string>();
    const sequences = new Set<string>();
    const problems = new Set<string>();
    let [shortest, longest] = [Infinity, 0];

    for (let run = 0; run < runs; run++) {
        const session = newSession(`run-${run}`);
        let pages = resolvePages(survey, session);
        for (let i = 0; i < pages.length; i++) {
            const page = pages[i];
            for (const id of page.questionIds) {
                const question = survey.questions[id];
                seen.add(id);
                for (const html of [question.html, ...question.choices.map((c) => c.html)]) {
                    const text = pipeText(html, survey, page.fields, session.answers);
                    if (/\$\{[a-z]+:\/\//.test(text)) problems.add(`${id}: piped text left over`);
                }
                session.answers[id] = randomAnswer(question, page, session);
            }
            const before = pages.slice(0, i + 1).map((p) => p.key).join();
            pages = resolvePages(survey, session);
            const after = pages.slice(0, i + 1).map((p) => p.key).join();
            if (before !== after) problems.add(`${page.key}: answering changed earlier pages`);
        }
        const keys = pages.map((page) => page.key);
        if (new Set(keys).size !== keys.length) problems.add("a page appears twice on one path");
        sequences.add(keys.join());
        ends.add(pages.at(-1)!.end?.redirectHost ?? (pages.at(-1)!.end?.message ? "message" : "plain"));
        shortest = Math.min(shortest, pages.length);
        longest = Math.max(longest, pages.length);

        // Switching a control and switching back must return to the same page.
        for (const control of survey.controls.filter((c) => c.options.length > 1)) {
            const first = pickOne(control.options);
            const second = pickOne(control.options.filter((option) => option !== first));
            applyOption(session, first);
            const path = resolvePages(survey, session).map((page) => page.key);
            const position = { key: pickOne(path), path };
            applyOption(session, second);
            const switched = resolvePages(survey, session);
            const { index } = relocate(position, switched);
            if (!switched[index]) problems.add(`${control.id}: switching leads to no page`);
            applyOption(session, first);
            if (relocate(position, resolvePages(survey, session)).moved) {
                problems.add(`${control.id}: switching back loses the page`);
            }
        }
    }

    const unseen = Object.keys(survey.questions).filter((id) => !seen.has(id));
    console.log(`${survey.id}: ${runs} runs, ${sequences.size} distinct paths`);
    console.log(`  ${shortest}–${longest} pages; endings: ${[...ends].join(", ")}`);
    console.log(`  ${seen.size} of ${Object.keys(survey.questions).length} questions shown`);
    if (unseen.length > 0) console.log(`  Never shown: ${unseen.join(", ")}`);
    for (const problem of problems) console.error(`  problem: ${problem}`);
    if (problems.size > 0) process.exit(1);
}

/** Compare saved Qualtrics pages with the questions a survey needs. */
function captures(surveyPath: string, folder: string): void {
    const survey = readSurvey(surveyPath);
    const files = readdirSync(folder, { recursive: true, encoding: "utf8" });
    const found = new Map<string, string[]>();
    for (const file of files.filter((name) => /\.html?$/i.test(name)).sort()) {
        const html = readFileSync(join(folder, file), "utf8");
        const ids = [...new Set(html.match(/QID\d+/g) ?? [])].filter((id) => survey.questions[id]);
        console.log(`${file}: ${ids.join(", ") || "no questions from this survey"}`);
        for (const id of ids) found.set(id, [...(found.get(id) ?? []), file]);
    }
    console.log(`Stylesheets: ${files.filter((name) => /\.css/i.test(name)).length}`);
    const questions = Object.values(survey.questions);
    const missing = questions.filter((question) => !found.has(question.id));
    const types = new Set(questions.filter((q) => found.has(q.id)).map((q) => q.type));
    const missingTypes = new Set(missing.map((q) => q.type).filter((type) => !types.has(type)));
    console.log(`${found.size} of ${questions.length} questions captured`);
    if (missing.length > 0) console.log(`Missing: ${missing.map((q) => q.id).join(", ")}`);
    if (missingTypes.size > 0) {
        console.log(`Question types with no capture at all: ${[...missingTypes].join(", ")}`);
    }
}

// ---------------------------------------------------------------------------------------------

function option(name: string): string | undefined {
    const index = process.argv.indexOf(`--${name}`);
    return index === -1 ? undefined : process.argv[index + 1];
}

const [command, first, second] = process.argv.slice(2);
if (command === "inspect" && first) inspect(first);
else if (command === "extract" && first) extract(first, option("out"));
else if (command === "paths" && first) paths(first, Number(option("runs") ?? 500));
else if (command === "captures" && first && second) captures(first, second);
else {
    console.error("Usage: qsf.ts inspect|extract|paths|captures <file> …  (see the file header)");
    process.exit(1);
}
