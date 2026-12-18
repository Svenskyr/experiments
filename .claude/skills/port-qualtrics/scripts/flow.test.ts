import { expect, test } from "bun:test";
import {
    applyOption,
    evaluate,
    newSession,
    pipeText,
    relocate,
    resolvePages,
} from "#lib/exp/qualtrics/v1/flow.ts";
import type { Question, Survey } from "#lib/exp/qualtrics/v1/Survey.ts";

function question(id: string, rest: Partial<Question> = {}): Question {
    return {
        id, tag: id, type: "text", html: "", choices: [], order: { slots: [], shuffle: [] },
        columns: [], labels: [], config: {}, validation: { required: false }, ...rest,
    };
}

// intro → (arm A: only-a) | (arm B: only-b) → outro
const survey: Survey = {
    id: "fixture", title: "", skin: "", css: "", nextLabel: "", controls: [],
    questions: Object.fromEntries(
        ["QID1", "QID2", "QID3", "QID4"].map((id) => [id, question(id)]),
    ),
    blocks: Object.fromEntries(
        [["intro", "QID1"], ["only-a", "QID2"], ["only-b", "QID3"], ["outro", "QID4"]]
            .map(([id, qid]) => [id, { id, pages: [[qid]] }]),
    ),
    flow: [
        {
            kind: "randomizer", id: "R", pick: 1, children: [
                { kind: "set", id: "A", fields: [{ name: "arm", value: "a" }] },
                { kind: "set", id: "B", fields: [{ name: "arm", value: "b" }] },
            ],
        },
        { kind: "block", id: "F1", blockId: "intro" },
        ...["a", "b"].map((arm) => ({
            kind: "branch" as const, id: `if-${arm}`,
            when: { kind: "field" as const, field: "arm", op: "EqualTo" as const, value: arm },
            children: [{ kind: "block" as const, id: `F-${arm}`, blockId: `only-${arm}` }],
        })),
        { kind: "block", id: "F4", blockId: "outro" },
    ],
};
const keys = (session: ReturnType<typeof newSession>) =>
    resolvePages(survey, session).map((page) => page.key);

test("switching treatment falls back to an earlier page; switching back restores it", () => {
    const session = newSession("seed");
    applyOption(session, { label: "A", picks: { R: ["A"] } });
    const path = keys(session);
    expect(path).toEqual(["intro/QID1", "only-a/QID2", "outro/QID4", "end"]);
    const position = { key: "only-a/QID2", path };

    applyOption(session, { label: "B", picks: { R: ["B"] } });
    expect(relocate(position, resolvePages(survey, session))).toEqual({ index: 0, moved: true });
    // A page both treatments share stays put.
    expect(relocate({ key: "outro/QID4", path }, resolvePages(survey, session)))
        .toEqual({ index: 2, moved: false });

    applyOption(session, { label: "A", picks: { R: ["A"] } });
    expect(relocate(position, resolvePages(survey, session))).toEqual({ index: 1, moved: false });
});

test("the same seed gives the same path", () => {
    expect(keys(newSession("x"))).toEqual(keys(newSession("x")));
});

test("when a randomizer shows every child, the last one to set a field wins", () => {
    const session = newSession("seed");
    session.picks.R = ["B", "A"];
    expect(resolvePages(survey, session)[0].fields.arm).toBe("a");
});

test("piped reader input is escaped", () => {
    const answers = { QID1: { values: { TEXT: "<b>&" } } };
    expect(pipeText("Hi ${q://QID1/ChoiceTextEntryValue}", survey, {}, answers))
        .toBe("Hi &lt;b&gt;&amp;");
});

test("comparisons with an unanswered question are false", () => {
    const logic = { kind: "value", qid: "QID1", key: "1", op: "LessThan", value: "5" } as const;
    expect(evaluate(logic, {}, {})).toBe(false);
    expect(evaluate(logic, {}, { QID1: { values: { 1: "4" } } })).toBe(true);
});
