/**
 * Data model for an archived Qualtrics survey. Generated from a .qsf export by
 * `.claude/skills/port-qualtrics/scripts/qsf.ts`; not written by hand.
 *
 * IDs (questions, choices, blocks, flow nodes) are Qualtrics' own, so a port can be compared with
 * its source.
 */

export type Comparison =
    | "EqualTo"
    | "NotEqualTo"
    | "Empty"
    | "NotEmpty"
    | "MatchesRegex"
    | "LessThan"
    | "LessThanOrEqual"
    | "GreaterThan"
    | "GreaterThanOrEqual";

export type Logic =
    | { kind: "and" | "or"; terms: Logic[] }
    | { kind: "const"; value: boolean }
    | { kind: "field"; field: string; op: Comparison; value: string }
    | { kind: "choice"; qid: string; choiceId: string; selected: boolean }
    | { kind: "value"; qid: string; key: string; op: Comparison; value: string };

/** Display order. A `null` slot is filled from `shuffle`, in seeded random order. */
export interface Order {
    slots: (string | null)[];
    shuffle: string[];
}

export interface Choice {
    id: string;
    html: string;
    when?: Logic | undefined;
    textEntry?: boolean | undefined;
    numeric?: boolean | undefined;
}

export interface Validation {
    required: boolean;
    minChars?: number | undefined;
    number?: { min?: number | undefined; max?: number | undefined; decimals?: number | undefined };
    total?: number | undefined;
    custom?: Logic | undefined; // Must hold for the page to submit
    message?: string | undefined; // Text of the custom error message
}

export type QuestionType =
    | "text"
    | "radio"
    | "checkbox"
    | "short-text"
    | "form"
    | "likert-matrix"
    | "text-matrix"
    | "slider"
    | "constant-sum"
    | "timing";

/** Custom JavaScript, rewritten as a component. `kind` selects the component; the rest is its props. */
export interface Behavior {
    kind: string;
    [prop: string]: unknown;
}

export interface Question {
    id: string;
    tag: string; // Data export tag
    type: QuestionType;
    html: string;
    choices: Choice[];
    order: Order;
    columns: Choice[]; // Matrix columns
    labels: string[]; // Slider labels
    config: Record<string, unknown>; // Qualtrics presentation settings, e.g. CSSliderMax
    defaultText?: string | undefined;
    when?: Logic | undefined;
    validation: Validation;
    behavior?: Behavior | undefined;
}

export interface Block {
    id: string;
    pages: string[][]; // Question IDs per page. Ignored when `order` is set.
    order?: Order | undefined;
    perPage?: number | undefined; // With `order`: questions per page; 0 puts all on one page
}

export type FlowNode =
    | { kind: "block"; id: string; blockId: string }
    | { kind: "set"; id: string; fields: { name: string; value?: string | undefined }[] }
    | { kind: "branch"; id: string; when: Logic; children: FlowNode[] }
    | { kind: "randomizer"; id: string; pick: number; children: FlowNode[] }
    | { kind: "group"; id: string; children: FlowNode[] }
    | { kind: "end"; id: string; message?: string | undefined; redirectHost?: string | undefined };

/** One setting of a reader control: the URL fields and randomizer outcomes it fixes. */
export interface ControlOption {
    label: string;
    fields?: Record<string, string> | undefined;
    picks?: Record<string, string[]> | undefined; // Randomizer ID → child IDs, in order
}

export interface Control {
    id: string;
    label: string;
    options: ControlOption[];
}

export interface Survey {
    id: string;
    title: string;
    skin: string;
    css: string;
    nextLabel: string;
    controls: Control[];
    blocks: Record<string, Block>;
    questions: Record<string, Question>;
    flow: FlowNode[];
}
