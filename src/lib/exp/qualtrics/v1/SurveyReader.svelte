<script lang="ts">
import { tick, untrack } from "svelte";
import { type AnswerError, checkPage, defaultAnswers } from "./answers.ts";
import { applyOption, newSession, type Position, relocate, resolvePages } from "./flow.ts";
import QuestionView from "./QuestionView.svelte";
import "./skins/2014.css";
import type { Survey } from "./Survey.ts";

let { survey }: { survey: Survey } = $props();

// The first option of each control. Changing `survey` needs a new component, so it is not tracked.
let optionIndexes = $state(untrack(() => survey.controls.map(() => 0)));
// A fixed first seed, so the server and the browser render the same choice order.
let session = $state(untrack(() => startSession(survey.id)));
let position: Position = $state.raw({ key: "", path: [] });
let errors: Record<string, AnswerError> = $state.raw({});
let frame: HTMLElement | undefined = $state();

const pages = $derived(resolvePages(survey, session));
const location = $derived(
    position.key ? relocate(position, pages) : { index: 0, moved: false },
);
const page = $derived(pages[location.index]);
// The seconds allowed, if this page is a timed task
const timeLimit = $derived(
    page.questionIds.map((qid) => survey.questions[qid].behavior)
        .find((behavior) => behavior?.kind === "timed-sums")?.seconds,
);
// Reader notes for errors whose original text is missing, until the answer is fixed
const unarchivedErrors = $derived.by(() => {
    const remaining = checkPage(survey, page, session);
    return Object.keys(errors).filter((qid) => !errors[qid].message && remaining[qid]);
});

function startSession(seed: string) {
    const started = newSession(seed);
    started.answers = defaultAnswers(survey);
    survey.controls.forEach((control, i) => applyOption(started, control.options[optionIndexes[i]]));
    return started;
}

async function goTo(index: number) {
    position = { key: pages[index].key, path: pages.map(({ key }) => key) };
    errors = {};
    await tick();
    frame?.focus({ preventScroll: true });
    if (frame && frame.getBoundingClientRect().top < 0) frame.scrollIntoView();
}

async function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    errors = checkPage(survey, page, session);
    const firstInvalid = page.questionIds.find((qid) => errors[qid]);
    if (!firstInvalid) return goTo(location.index + 1);
    await tick();
    document.getElementById(firstInvalid)?.scrollIntoView(); // As Qualtrics did
}

function handleSelectOption(controlIndex: number, optionIndex: number) {
    optionIndexes[controlIndex] = optionIndex;
    applyOption(session, survey.controls[controlIndex].options[optionIndex]);
    errors = {};
}

function handleRestart() {
    session = startSession(crypto.randomUUID());
    goTo(0);
}
</script>

<section class="reader" aria-label="Reader controls">
    <h1>{survey.title}</h1>
    <p>
        This is an archived copy of the survey that participants completed. Your answers stay in this
        browser tab. Nothing is recorded.
    </p>
    <div class="controls">
        {#each survey.controls as control, controlIndex (control.id)}
            <label>
                {control.label}
                <select
                    value={optionIndexes[controlIndex]}
                    onchange={(event) =>
                        handleSelectOption(controlIndex, event.currentTarget.selectedIndex)}
                >
                    {#each control.options as option, optionIndex (option.label)}
                        <option value={optionIndex}>{option.label}</option>
                    {/each}
                </select>
            </label>
        {/each}
        <div class="navigation">
            <button
                type="button"
                disabled={location.index === 0}
                onclick={() => goTo(location.index - 1)}
            >
                Previous page
            </button>
            <button
                type="button"
                disabled={location.index === pages.length - 1}
                onclick={() => goTo(location.index + 1)}
            >
                Skip page
            </button>
            <button type="button" onclick={handleRestart}>Restart</button>
        </div>
    </div>
    <p class="hint">
        Participants could not go back or skip pages. Restarting clears your answers and draws a new
        random order for the answer choices.
    </p>
    <div role="status">
        {#if location.moved}
            <p class="notice">
                The page you were on is not part of this version. This is the nearest earlier page.
            </p>
        {/if}
        {#if timeLimit}
            <p class="notice">
                Participants had {timeLimit} seconds for this page. They saw no clock, and the Next
                button was hidden. The page advances when the time runs out. Each time the window
                loses focus, the clock loses 5 seconds and runs faster until focus returns. To leave
                earlier, use “Skip page”.
            </p>
        {/if}
        {#each unarchivedErrors as qid (qid)}
            <p class="notice">
                The survey does not accept this answer. Participants saw an error message here. Its original text is not archived.
            </p>
        {/each}
    </div>
</section>

{#if page.end}
    <section class="reader end" bind:this={frame} tabindex="-1">
        <h2>End of the survey</h2>
        {#if page.end.message}
            <div>{@html page.end.message}</div>
        {/if}
        {#if page.end.redirectHost}
            <p>Participants were sent to {page.end.redirectHost}.</p>
        {/if}
    </section>
{:else}
    <section class="qualtrics-2014" aria-label="Survey" bind:this={frame} tabindex="-1">
        <form class="SkinInner" novalidate autocomplete="off" onsubmit={handleSubmit}>
            {#key page.key}
                <div class="Questions">
                    {#each page.questionIds as qid (qid)}
                        <QuestionView
                            {survey}
                            question={survey.questions[qid]}
                            {page}
                            bind:session
                            error={errors[qid]}
                            onTimeout={() => goTo(location.index + 1)}
                        />
                    {/each}
                </div>
            {/key}
            <div class="Buttons">
                {#if !timeLimit}
                    <input class="NextButton" type="submit" value={survey.nextLabel} />
                {/if}
            </div>
        </form>
        <div class="Plug"><span>Powered by Qualtrics</span></div>
    </section>
{/if}

<style>
.reader {
    max-width: 770px;
    width: 95%;
    margin: 0 auto;
    padding: 1rem 0;
    color: light-dark(oklch(20% 0 0), oklch(92% 0 0));
}

h1 {
    font-size: 1.25rem;
    text-align: left;
    padding: 0 0 0.5rem;
}

.controls {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    justify-content: space-between;
    gap: 0.75rem;
    margin-top: 1rem;
}

label {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    max-width: 100%;
    font-size: 0.875rem;
}

select {
    max-width: 100%;
}

select,
button {
    font-size: 0.875rem;
    padding: 0.25rem 0.5rem;
}

.navigation {
    display: flex;
    gap: 0.5rem;
}

.hint {
    margin-top: 0.5rem;
    font-size: 0.8125rem;
    color: light-dark(oklch(40% 0 0), oklch(75% 0 0));
}

.notice {
    margin-top: 0.75rem;
    padding: 0.5rem 0.75rem;
    border-left: 3px solid oklch(65% 0.15 70);
    background: light-dark(oklch(96% 0.04 85), oklch(30% 0.04 85));
}

.end {
    text-align: center;
    outline: none;
}
</style>
