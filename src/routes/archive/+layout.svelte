<script lang="ts">
let { children } = $props();
</script>

{@render children()}

<style>
/* The production build compiles `light-dark()` to variables that only this declaration sets. */
:global(:root) {
    color-scheme: light dark;
}
</style>
