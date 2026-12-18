<script lang="ts">
import { setValue } from "./answers.ts";
import type { Session } from "./flow.ts";
import type { Choice, Question } from "./Survey.ts";
import { blockNonDigits, scoreSums } from "./timedSums.ts";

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

const isTimed = $derived(question.behavior?.kind === "timed-sums");

function handleInput(key: string, value: string) {
    setValue(session, question.id, key, value);
    if (isTimed) scoreSums(question, session);
}
</script>

<table class="ChoiceStructure">
    <thead>
        <tr class="Answers">
            <td class="c1" style:width="{question.config.ChoiceColumnWidthPixels}px"></td>
            {#each question.columns as column (column.id)}
                <th scope="col" id="{question.id}-column-{column.id}">{@html pipe(column.html)}</th>
            {/each}
        </tr>
    </thead>
    <tbody>
        {#each choices as choice (choice.id)}
            <tr class="ChoiceRow">
                <th scope="row" class="c1" id="{question.id}-row-{choice.id}">
                    {@html pipe(choice.html)}
                </th>
                {#each question.columns as column (column.id)}
                    {const key = $derived(`${choice.id}/${column.id}`)}
                    <td>
                        <input
                            type="text"
                            autocomplete="off"
                            aria-labelledby="{question.id}-row-{choice.id} {question.id}-column-{column.id}"
                            value={session.answers[question.id]?.values?.[key] ?? ""}
                            onkeypress={isTimed ? blockNonDigits : undefined}
                            oninput={(event) => handleInput(key, event.currentTarget.value)}
                        />
                    </td>
                {/each}
            </tr>
        {/each}
    </tbody>
</table>
