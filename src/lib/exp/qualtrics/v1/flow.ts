/**
 * Flow engine: which pages a reader sees, given their seed, control settings, and answers.
 *
 * `resolvePages` recomputes the whole path from scratch. Nothing about the path is stored, so a
 * reader can change treatment at any point without restarting.
 */

import { FisherYatesShuffle } from "#lib/common/Randomization/v1/Randomization.ts";
import type {
    Block,
    Choice,
    Comparison,
    ControlOption,
    FlowNode,
    Logic,
    Order,
    Question,
    Survey,
} from "./Survey.ts";

export interface Answer {
    selected?: string[] | undefined; // Choice IDs
    values?: Record<string, string> | undefined; // "TEXT", "<choiceId>", or "<choiceId>/<columnId>"
}

export interface Session {
    seed: string;
    answers: Record<string, Answer>; // By question ID
    fields: Record<string, string>; // URL fields
    picks: Record<string, string[]>; // Fixed randomizer outcomes
    scriptFields: Record<string, string>; // Fields set by a question's behavior; override the flow's
}

export interface Page {
    key: string; // Stable across treatments
    questionIds: string[];
    fields: Record<string, string>; // Embedded data as of this page
    end?: { message?: string | undefined; redirectHost?: string | undefined } | undefined;
}

/** The page a reader chose, and the path they were on when they chose it. */
export interface Position {
    key: string;
    path: string[];
}

export function newSession(seed: string, fields: Record<string, string> = {}): Session {
    return { seed, answers: {}, fields: { ...fields }, picks: {}, scriptFields: {} };
}

/** Apply a reader control. Answers are kept. */
export function applyOption(session: Session, option: ControlOption): void {
    Object.assign(session.fields, option.fields);
    Object.assign(session.picks, option.picks);
}

function compare(actual: string, op: Comparison, expected: string): boolean {
    switch (op) {
        case "EqualTo":
            return actual === expected;
        case "NotEqualTo":
            return actual !== expected;
        case "Empty":
            return actual === "";
        case "NotEmpty":
            return actual !== "";
        case "MatchesRegex":
            return new RegExp(expected).test(actual);
        default:
            if (actual === "") return false;
    }
    const difference = Number(actual) - Number(expected);
    switch (op) {
        case "LessThan":
            return difference < 0;
        case "LessThanOrEqual":
            return difference <= 0;
        case "GreaterThan":
            return difference > 0;
        case "GreaterThanOrEqual":
            return difference >= 0;
    }
}

/** A question that was never shown counts as "not selected" and as an empty value. */
export function evaluate(
    logic: Logic,
    fields: Record<string, string>,
    answers: Record<string, Answer>,
): boolean {
    switch (logic.kind) {
        case "const":
            return logic.value;
        case "and":
            return logic.terms.every((term) => evaluate(term, fields, answers));
        case "or":
            return logic.terms.some((term) => evaluate(term, fields, answers));
        case "field":
            return compare(fields[logic.field] ?? "", logic.op, logic.value);
        case "choice": {
            const selected = answers[logic.qid]?.selected ?? [];
            return selected.includes(logic.choiceId) === logic.selected;
        }
        case "value":
            return compare(answers[logic.qid]?.values?.[logic.key] ?? "", logic.op, logic.value);
    }
}

function applyOrder(order: Order, seed: string): string[] {
    const shuffled = FisherYatesShuffle(order.shuffle, seed);
    let next = 0;
    return order.slots.map((slot) => slot ?? shuffled[next++]);
}

/** Visible choices, in this reader's order. */
export function visibleChoices(question: Question, page: Page, session: Session): Choice[] {
    const byId = new Map(question.choices.map((choice) => [choice.id, choice]));
    return applyOrder(question.order, `${session.seed}:${question.id}`)
        .map((id) => byId.get(id)!)
        .filter((choice) => !choice.when || evaluate(choice.when, page.fields, session.answers));
}

function escapeHtml(text: string): string {
    return text
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");
}

function pipedValue(
    source: string,
    survey: Survey,
    fields: Record<string, string>,
    answers: Record<string, Answer>,
    encode: (text: string) => string,
): string {
    const field = source.match(/^e:\/\/Field\/(.+)$/);
    if (field) return encode(fields[field[1]] ?? "");

    const answer = source.match(/^q:\/\/(QID\d+)\/(.+)$/);
    if (answer) {
        const [, qid, locator] = answer;
        if (locator === "ChoiceGroup/SelectedChoices") {
            const selected = answers[qid]?.selected ?? [];
            return (survey.questions[qid]?.choices ?? [])
                .filter((choice) => selected.includes(choice.id))
                .map((choice) => choice.html)
                .join(", ");
        }
        const value = locator.match(/^Choice(?:Text|Numeric)EntryValue(?:\/(.+))?$/);
        if (value) return encode(answers[qid]?.values?.[value[1] ?? "TEXT"] ?? "");
    }
    throw new Error(`Unsupported piped text: \${${source}}`);
}

/** Replace `${e://…}` and `${q://…}`. Values are HTML-escaped unless `encode` says otherwise. */
export function pipeText(
    html: string,
    survey: Survey,
    fields: Record<string, string>,
    answers: Record<string, Answer>,
    encode: (text: string) => string = escapeHtml,
): string {
    return html.replace(
        /\$\{([eq]:\/\/[^}]+)\}/g,
        (_, source: string) => pipedValue(source, survey, fields, answers, encode),
    );
}

/** The randomizer children shown, in order: the fixed outcome if there is one, else seeded. */
export function pickedChildren(
    node: FlowNode & { kind: "randomizer" },
    session: Session,
): FlowNode[] {
    const fixed = session.picks[node.id];
    if (fixed) {
        return fixed.flatMap((id) => node.children.filter((child) => child.id === id));
    }
    return FisherYatesShuffle(node.children, `${session.seed}:${node.id}`).slice(0, node.pick);
}

function blockPages(block: Block, seed: string): string[][] {
    if (!block.order) return block.pages;
    const ids = applyOrder(block.order, `${seed}:${block.id}`);
    if (!block.perPage) return [ids];
    const pages: string[][] = [];
    for (let i = 0; i < ids.length; i += block.perPage) {
        pages.push(ids.slice(i, i + block.perPage));
    }
    return pages;
}

/** Every page on the reader's path. Pages after the current one assume no further answers. */
export function resolvePages(survey: Survey, session: Session): Page[] {
    const pages: Page[] = [];
    const flowFields: Record<string, string> = { ...session.fields };
    const currentFields = () => ({ ...flowFields, ...session.scriptFields });

    // Returns false once the survey has ended.
    function walk(nodes: FlowNode[]): boolean {
        for (const node of nodes) {
            switch (node.kind) {
                case "set":
                    for (const { name, value } of node.fields) {
                        if (value === undefined) continue; // Comes from the URL
                        flowFields[name] = pipeText(
                            value,
                            survey,
                            currentFields(),
                            session.answers,
                            (text) => text, // Escaped when displayed
                        );
                    }
                    break;
                case "block": {
                    const fields = currentFields();
                    for (const ids of blockPages(survey.blocks[node.blockId], session.seed)) {
                        const questionIds = ids.filter((id) => {
                            const when = survey.questions[id].when;
                            return !when || evaluate(when, fields, session.answers);
                        });
                        // A page with nothing to show is skipped. A hidden timer is not content.
                        if (questionIds.every((id) => survey.questions[id].type === "timing")) {
                            continue;
                        }
                        pages.push({ key: `${node.blockId}/${ids[0]}`, questionIds, fields });
                    }
                    break;
                }
                case "branch":
                    if (
                        evaluate(node.when, currentFields(), session.answers)
                        && !walk(node.children)
                    ) return false;
                    break;
                case "randomizer":
                    if (!walk(pickedChildren(node, session))) return false;
                    break;
                case "group":
                    if (!walk(node.children)) return false;
                    break;
                case "end":
                    pages.push({
                        key: "end",
                        questionIds: [],
                        fields: currentFields(),
                        end: { message: node.message, redirectHost: node.redirectHost },
                    });
                    return false;
            }
        }
        return true;
    }

    if (walk(survey.flow)) {
        pages.push({ key: "end", questionIds: [], fields: currentFields(), end: {} });
    }
    return pages;
}

/**
 * Where to show the reader after their path changed. If the page they chose is gone, use the
 * nearest earlier page that still exists. `position` is not updated, so undoing the change brings
 * them back to the page they chose.
 */
export function relocate(position: Position, pages: Page[]): { index: number; moved: boolean } {
    const indexByKey = new Map(pages.map((page, index) => [page.key, index]));
    const exact = indexByKey.get(position.key);
    if (exact !== undefined) return { index: exact, moved: false };
    for (let i = position.path.indexOf(position.key) - 1; i >= 0; i--) {
        const index = indexByKey.get(position.path[i]);
        if (index !== undefined) return { index, moved: true };
    }
    return { index: 0, moved: true };
}
