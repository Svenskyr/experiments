<script lang="ts">
import { type AnswerError, selectChoice, selectOnly, setValue } from "./answers.ts";
import ConstantSum from "./ConstantSum.svelte";
import { copyCode } from "./copyCode.ts";
import Disclosure from "./Disclosure.svelte";
import { type Page, pipeText, type Session, visibleChoices } from "./flow.ts";
import Sliders from "./Sliders.svelte";
import type { Question, Survey } from "./Survey.ts";
import TextMatrix from "./TextMatrix.svelte";
import { timedSums } from "./timedSums.ts";

let {
    survey,
    question,
    page,
    session = $bindable(),
    error,
    onTimeout,
}: {
    survey: Survey;
    question: Question;
    page: Page;
    session: Session;
    error?: AnswerError | undefined;
    onTimeout: () => void; // A timed task ran out of time
} = $props();

// Qualtrics' type and selector codes, which its stylesheet uses as class names
const TYPE_CLASSES: Partial<Record<Question["type"], [outer: string, inner: string]>> = {
    "text": ["DB", "TB"],
    "radio": ["MC", "SAVR"],
    "checkbox": ["MC", "MAVR"],
    "short-text": ["TE", "SL"],
    "text-matrix": ["Matrix", "TE"],
    "slider": ["Slider", "HSLIDER"],
    "constant-sum": ["CS", "HSLIDER"],
    "timing": ["Timing", "D"],
};

const [outerClass, innerClass] = $derived.by(() => {
    const classes = TYPE_CLASSES[question.type];
    if (!classes) throw new Error(`${question.id}: no renderer for type "${question.type}"`);
    return classes;
});
const choices = $derived(visibleChoices(question, page, session));
const answer = $derived(session.answers[question.id]);
const inputId = $derived(`${question.id}-input`);
const errorId = $derived(`${question.id}-error`);

function pipe(html: string): string {
    return pipeText(html, survey, page.fields, session.answers);
}

function handleSelect(choiceId: string, isSelected: boolean) {
    if (question.type === "radio") selectOnly(session, question.id, choiceId);
    else selectChoice(session, question.id, choiceId, isSelected);
}
</script>

<div
    class={["QuestionOuter", outerClass, { Highlight: error?.reason === "missing" }]}
    id={question.id}
    {@attach question.behavior?.kind === "copy-code" && copyCode}
    {@attach question.behavior?.kind === "timed-sums" && timedSums(question, session, onTimeout)}
>
    {#if error?.message}
        <div class="ValidationError" id={errorId} role="alert">{@html error.message}</div>
    {/if}
    <div class={["Inner", innerClass]}>
        {#if question.type === "radio" || question.type === "checkbox"}
            <fieldset aria-describedby={error?.message ? errorId : undefined}>
                <legend><div class="QuestionText">{@html pipe(question.html)}</div></legend>
                <div class="QuestionBody">
                    <ul class="ChoiceStructure">
                        {#each choices as choice (choice.id)}
                            {const choiceInputId = $derived(`${question.id}-${choice.id}`)}
                            {const isSelected = $derived(
                                answer?.selected?.includes(choice.id) ?? false,
                            )}
                            <li class="Selection">
                                <input
                                    type={question.type}
                                    id={choiceInputId}
                                    name={question.id}
                                    value={choice.id}
                                    checked={isSelected}
                                    onchange={(event) =>
                                        handleSelect(choice.id, event.currentTarget.checked)}
                                />
                                <span class="LabelWrapper">
                                    <label
                                        for={choiceInputId}
                                        class={[
                                            question.type === "radio"
                                                ? "SingleAnswer"
                                                : "MultipleAnswer",
                                            { "q-checked": isSelected },
                                        ]}
                                    >
                                        <span>{@html pipe(choice.html)}</span>
                                    </label>
                                </span>
                                <div class="clear"></div>
                            </li>
                        {/each}
                    </ul>
                </div>
            </fieldset>
        {:else if question.type === "short-text"}
            <label for={inputId} class="QuestionText">{@html pipe(question.html)}</label>
            <div class="QuestionBody">
                <div class="ChoiceStructure">
                    <input
                        type="text"
                        class="InputText"
                        id={inputId}
                        autocomplete="off"
                        style:width={question.config.InputWidth
                            ? `${question.config.InputWidth}px`
                            : undefined}
                        aria-invalid={error ? true : undefined}
                        aria-describedby={error?.message ? errorId : undefined}
                        value={answer?.values?.TEXT ?? ""}
                        oninput={(event) =>
                            setValue(session, question.id, "TEXT", event.currentTarget.value)}
                    />
                </div>
            </div>
        {:else if question.type === "text-matrix" || question.type === "slider"
            || question.type === "constant-sum"}
            <fieldset aria-describedby={error?.message ? errorId : undefined}>
                <legend><div class="QuestionText">{@html pipe(question.html)}</div></legend>
                <div class="QuestionBody">
                    {#if question.type === "text-matrix"}
                        <TextMatrix {question} {choices} {pipe} bind:session />
                    {:else if question.type === "slider"}
                        <Sliders {question} {choices} {pipe} bind:session />
                    {:else}
                        <ConstantSum {question} {choices} {pipe} bind:session />
                    {/if}
                </div>
            </fieldset>
        {:else if question.type === "text"}
            <div class="QuestionText">{@html pipe(question.html)}</div>
            <div class="QuestionBody"></div>
        {/if}
    </div>
    {#if question.behavior?.kind === "disclosure"}
        <Disclosure
            label={String(question.behavior.label)}
            html={String(question.behavior.html)}
        />
    {/if}
</div>
