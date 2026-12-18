/**
 * The `timed-sums` behavior: a hidden clock for a page of addition problems, and their score.
 *
 * The original also took 10 seconds off when the page was reloaded. Here, reloading restarts the
 * survey, so there is no clock to take them from.
 */

import { untrack } from "svelte";
import type { Attachment } from "svelte/attachments";
import type { Session } from "./flow.ts";
import type { Question } from "./Survey.ts";

const FOCUS_LOSS_SECONDS = 5;
const FOCUS_LOSS_SPEEDUP = 1.3; // Per loss, until focus returns

/** The problem's sum, from its text, e.g. "73 + 88 + 63 + 84 + 26 =". */
export function correctSum(html: string): number {
    const addends = html.replace(/<[^>]+>/g, "").match(/\d+/g) ?? [];
    return addends.reduce((sum, addend) => sum + Number(addend), 0);
}

/** Store the number of correct answers in the question's embedded data field. */
export function scoreSums(question: Question, session: Session): void {
    const values = session.answers[question.id]?.values ?? {};
    const correct = question.choices.filter((choice) =>
        values[`${choice.id}/${question.columns[0].id}`]?.trim() === String(correctSum(choice.html))
    );
    session.scriptFields[String(question.behavior?.scoreField)] = String(correct.length);
}

export function blockNonDigits(event: KeyboardEvent): void {
    if (!/^\d$/.test(event.key)) event.preventDefault();
}

/** Run the clock while the question is on the page. */
export function timedSums(
    question: Question,
    session: Session,
    onTimeout: () => void,
): Attachment {
    return () => {
        let secondsLeft = Number(question.behavior?.seconds);
        let focusLosses = 0;
        let timer: ReturnType<typeof setInterval> | undefined;

        function run(interval: number) {
            clearInterval(timer);
            timer = setInterval(() => {
                secondsLeft--;
                if (secondsLeft > 0) return;
                stop();
                session.scriptFields[String(question.behavior?.focusField)] = String(focusLosses);
                onTimeout();
            }, interval);
        }

        // As in the original, switching tabs fires both `visibilitychange` and `blur`, so it counts
        // as two losses. Switching to another window counts as one.
        function handleFocusChange() {
            if (document.hidden || !document.hasFocus()) {
                focusLosses++;
                secondsLeft -= FOCUS_LOSS_SECONDS;
                run(1000 / FOCUS_LOSS_SPEEDUP ** focusLosses);
            } else {
                run(1000);
            }
        }

        function stop() {
            clearInterval(timer);
            document.removeEventListener("visibilitychange", handleFocusChange);
            window.removeEventListener("blur", handleFocusChange);
            window.removeEventListener("focus", handleFocusChange);
        }

        // Untracked, so that typing an answer does not restart the clock
        untrack(() => scoreSums(question, session));
        document.addEventListener("visibilitychange", handleFocusChange);
        window.addEventListener("blur", handleFocusChange);
        window.addEventListener("focus", handleFocusChange);
        run(1000);
        return stop;
    };
}
