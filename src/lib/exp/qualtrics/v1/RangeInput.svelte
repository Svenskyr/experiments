<script lang="ts">
let {
    min,
    max,
    value,
    labelledBy,
    onselect,
}: {
    min: number;
    max: number;
    value: string | undefined; // Undefined until the reader uses the slider
    labelledBy: string;
    onselect: (value: string) => void;
} = $props();

/** A range input sends no event if its value stays the same, so choosing the start needs this. */
function handleSelectCurrent(event: Event & { currentTarget: HTMLInputElement }) {
    onselect(event.currentTarget.value);
}

function handleKeydown(event: KeyboardEvent & { currentTarget: HTMLInputElement }) {
    if (/^(Arrow|Home|End|Page)/.test(event.key)) handleSelectCurrent(event);
}
</script>

<input
    type="range"
    class={{ activated: value }}
    {min}
    {max}
    step="1"
    aria-labelledby={labelledBy}
    value={value || min}
    oninput={(event) => onselect(event.currentTarget.value)}
    onclick={handleSelectCurrent}
    onkeydown={handleKeydown}
/>
