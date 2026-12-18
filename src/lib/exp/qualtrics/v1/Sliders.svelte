<script lang="ts">
import { setValue, sliderRange } from "./answers.ts";
import type { Session } from "./flow.ts";
import RangeInput from "./RangeInput.svelte";
import type { Choice, Question } from "./Survey.ts";

let {
    question,
    choices,
    pipe,
    session = $bindable(),
}: {
    question: Question;
    choices: Choice[];
    pipe: (html: string) => string;
    session: Session;
} = $props();

const range = $derived(sliderRange(question));

/** Width of a cell centered on its tick. The first and last cells are half as wide. */
function cellWidth(index: number, count: number): string {
    const isEdge = index === 0 || index === count - 1;
    return `${100 / (count - 1) / (isEdge ? 2 : 1)}%`;
}
</script>

{#if question.labels.length > 0}
    <ul class="labels">
        {#each question.labels as label, i (i)}
            <li style:width={cellWidth(i, question.labels.length)}>{@html pipe(label)}</li>
        {/each}
    </ul>
{/if}
<ul class="numbers" aria-hidden="true">
    {#each range.ticks as tick, i (tick)}
        <li style:width={cellWidth(i, range.ticks.length)}>{tick}</li>
    {/each}
</ul>
{#each choices as choice (choice.id)}
    {const labelId = $derived(`${question.id}-${choice.id}-label`)}
    {const value = $derived(session.answers[question.id]?.values?.[choice.id])}
    <span class="statement" id={labelId}>{@html pipe(choice.html)}</span>
    <div class="track">
        <RangeInput
            min={range.min}
            max={range.max}
            {value}
            labelledBy={labelId}
            onselect={(selected) => setValue(session, question.id, choice.id, selected)}
        />
        {#if value}
            {const fraction = $derived((Number(value) - range.min) / (range.max - range.min))}
            <div
                class="sliderToolTip"
                aria-hidden="true"
                style:left="clamp(35px, calc(10px + {fraction} * (100% - 20px)), 100% - 35px)"
            >
                {value}
            </div>
        {/if}
    </div>
{/each}
