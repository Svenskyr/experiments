import type { Attachment } from "svelte/attachments";

/**
 * The `copy-code` behavior. The question's own HTML contains `#invitationCode`, `#copyButton`, and
 * `#copyFeedback`.
 */
export const copyCode: Attachment<HTMLElement> = (container) => {
    let timer: ReturnType<typeof setTimeout> | undefined;

    function showFeedback(text: string, color: string, duration: number) {
        const feedback = container.querySelector<HTMLElement>("#copyFeedback");
        if (!feedback) return;
        feedback.textContent = text;
        feedback.style.color = color;
        clearTimeout(timer);
        timer = setTimeout(() => (feedback.textContent = ""), duration);
    }

    async function handleClick(event: MouseEvent) {
        if (!(event.target as Element).closest("#copyButton")) return;
        event.preventDefault();
        const code = container.querySelector("#invitationCode")?.textContent;
        if (!code) return;
        try {
            await navigator.clipboard.writeText(code);
            showFeedback("Copied!", "green", 3000);
        } catch {
            showFeedback("Failed to copy code. Please try again.", "red", 5000);
        }
    }

    container.addEventListener("click", handleClick);
    return () => {
        container.removeEventListener("click", handleClick);
        clearTimeout(timer);
    };
};
