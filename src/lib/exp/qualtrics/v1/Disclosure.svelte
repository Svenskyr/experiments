<script lang="ts">
let { label, html }: { label: string; html: string } = $props();

let isOpen = $state(false);
</script>

<button type="button" aria-expanded={isOpen} onclick={() => (isOpen = !isOpen)}>{label}</button>
{#if isOpen}
    <!-- The original is a <p>, but it holds block elements, which HTML parsing would move out. -->
    <div>{@html html}</div>
{/if}
