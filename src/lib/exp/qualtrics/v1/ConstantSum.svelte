<script lang="ts">
import { setValue, sliderRange, sumOfValues } from "./answers.ts";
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
const answer = $derived(session.answers[question.id]);

/** Keep typed values on the slider's scale. Anything else restores the previous value. */
function handleType(choiceId: string, input: HTMLInputElement) {
    const typed = input.value.trim();
    const number = Math.round(Number(typed));
    if (typed === "" || Number.isFinite(number)) {
        const value = typed && String(Math.min(range.max, Math.max(range.min, number)));
        setValue(session, question.id, choiceId, value);
    }
    input.value = session.answers[question.id]?.values?.[choiceId] ?? "";
}
</script>

<table class="sliderGrid" role="presentation">
    <thead>
        <tr>
            <td></td>
            <td>
                <div class="LabelDescriptions">
                    {#each question.labels as label, i (i)}
                        <span>{@html pipe(label)}</span>
                    {/each}
                </div>
                <div class="xlabel" aria-hidden="true">
                    {#each range.ticks as tick (tick)}
                        <span style:left="{((tick - range.min) / (range.max - range.min)) * 100}%">
                            {tick}
                        </span>
                    {/each}
                </div>
            </td>
            <td></td>
        </tr>
    </thead>
    <tbody>
        {#each choices as choice (choice.id)}
            {const labelId = $derived(`${question.id}-${choice.id}-label`)}
            {const value = $derived(answer?.values?.[choice.id])}
            <tr>
                <th class="ylabel" id={labelId}>{@html pipe(choice.html)}</th>
                <td>
                    <RangeInput
                        min={range.min}
                        max={range.max}
                        {value}
                        labelledBy={labelId}
                        onselect={(selected) =>
                            setValue(session, question.id, choice.id, selected)}
                    />
                </td>
                <td class="value">
                    <input
                        type="text"
                        class="InputText ResultsInput"
                        inputmode="numeric"
                        autocomplete="off"
                        aria-labelledby={labelId}
                        value={value ?? ""}
                        onchange={(event) => handleType(choice.id, event.currentTarget)}
                    />
                </td>
            </tr>
        {/each}
        <tr>
            <th class="total">Total:</th>
            <td></td>
            <td class="totalValue"><output>{sumOfValues(answer)}</output></td>
        </tr>
    </tbody>
</table>
