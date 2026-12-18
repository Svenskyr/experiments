/** Commands that record answers, and the check Qualtrics ran when a participant clicked Next. */

import { type Answer, evaluate, type Page, type Session } from "./flow.ts";
import type { Question, Survey, Validation } from "./Survey.ts";

// Qualtrics' standard text. It is not in the export or the captured pages.
const REQUIRED_MESSAGE = "Please answer this question.";

export interface AnswerError {
    reason: "missing" | "invalid";
    message?: string | undefined; // Absent if the original text is not archived
}

function answerFor(session: Session, qid: string): Answer {
    session.answers[qid] ??= {};
    return session.answers[qid]; // Read back, so a `$state` session returns its proxy
}

export function selectOnly(session: Session, qid: string, choiceId: string): void {
    answerFor(session, qid).selected = [choiceId];
}

export function selectChoice(
    session: Session,
    qid: string,
    choiceId: string,
    isSelected: boolean,
): void {
    const answer = answerFor(session, qid);
    const others = (answer.selected ?? []).filter((id) => id !== choiceId);
    answer.selected = isSelected ? [...others, choiceId] : others;
}

export function setValue(session: Session, qid: string, key: string, value: string): void {
    const answer = answerFor(session, qid);
    answer.values = { ...answer.values, [key]: value };
}

/** Answers that questions start with: prefilled text and preset sliders. */
export function defaultAnswers(survey: Survey): Record<string, Answer> {
    const answers: Record<string, Answer> = {};
    for (const question of Object.values(survey.questions)) {
        if (question.defaultText) {
            answers[question.id] = { values: { TEXT: question.defaultText } };
        }
        if (question.type === "constant-sum" && question.config.CustomStart) {
            const { min, max } = sliderRange(question);
            const starts = question.config.SliderStartPositions as Record<string, number>;
            const values = Object.entries(starts).map(([id, fraction]) => [
                id,
                String(Math.round(min + fraction * (max - min))),
            ]);
            answers[question.id] = { values: Object.fromEntries(values) };
        }
    }
    return answers;
}

export function sliderRange(question: Question): { min: number; max: number; ticks: number[] } {
    const min = Number(question.config.CSSliderMin);
    const max = Number(question.config.CSSliderMax);
    const intervals = Number(question.config.GridLines);
    const ticks = Array.from(
        { length: intervals + 1 },
        (_, i) => min + (i * (max - min)) / intervals,
    );
    return { min, max, ticks };
}

export function sumOfValues(answer: Answer | undefined): number {
    return Object.values(answer?.values ?? {}).reduce((sum, value) => sum + Number(value), 0);
}

function isAnswered(question: Question, answer: Answer | undefined): boolean {
    const hasValue = (key: string) => Boolean(answer?.values?.[key]);
    switch (question.type) {
        case "radio":
        case "checkbox":
            return Boolean(answer?.selected?.length);
        case "slider":
            return question.choices.every(({ id }) => hasValue(id));
        case "text-matrix":
            return question.choices.every((row) =>
                question.columns.every((column) => hasValue(`${row.id}/${column.id}`))
            );
        default:
            return Object.values(answer?.values ?? {}).some((value) => value !== "");
    }
}

function isValidNumber(text: string, rule: NonNullable<Validation["number"]>): boolean {
    const value = Number(text);
    const decimals = text.split(".")[1]?.length ?? 0;
    return Number.isFinite(value)
        && value >= (rule.min ?? -Infinity)
        && value <= (rule.max ?? Infinity)
        && decimals <= (rule.decimals ?? Infinity);
}

function checkAnswer(question: Question, page: Page, session: Session): AnswerError | undefined {
    const { required, custom, message, number, total } = question.validation;
    const answer = session.answers[question.id];
    if (required && !isAnswered(question, answer)) {
        return { reason: "missing", message: REQUIRED_MESSAGE };
    }
    if (custom && !evaluate(custom, page.fields, session.answers)) {
        return { reason: "invalid", message };
    }
    const text = answer?.values?.TEXT?.trim();
    if (number && text && !isValidNumber(text, number)) return { reason: "invalid" };
    if (total !== undefined && sumOfValues(answer) !== total) return { reason: "invalid" };
    return undefined;
}

/** Errors that block Next, by question ID. */
export function checkPage(
    survey: Survey,
    page: Page,
    session: Session,
): Record<string, AnswerError> {
    const errors: Record<string, AnswerError> = {};
    for (const qid of page.questionIds) {
        const error = checkAnswer(survey.questions[qid], page, session);
        if (error) errors[qid] = error;
    }
    return errors;
}
