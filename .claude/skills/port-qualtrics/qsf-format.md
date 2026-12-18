# Notes on the .qsf format

A `.qsf` file is JSON. Qualtrics does not document it. These notes come from the CASP exports.

## Where things are

`SurveyElements` is a list; `Element` gives the kind.

| Element | Holds |
| --- | --- |
| `FL` | Flow: branches, randomizers, embedded data, endings |
| `BL` | Blocks: question order and page breaks. An object or an array, depending on the survey. |
| `SQ` | One question, including its `QuestionJS` |
| `SO` | Options: header script, custom CSS, skin name, Next label, redirect |
| `QO` | Quotas |

Not in the file: the skin's CSS and markup, and library messages (`MS_…`), which appear as IDs.

## Behavior that is easy to get wrong

- **Trash.** Deleted questions stay in the file, in a block of type `Trash`. They can be most of it.
- **Stale validation.** `CustomValidation` can remain when `Settings.Type` is `None`. It is not
  enforced.
- **Two texts.** `QuestionText_Unsafe` can be worded differently from `QuestionText`. The extractor
  uses `QuestionText` and warns. Which one participants saw must come from the captured page.
- **Randomizers that show everything.** With `SubSet` equal to the number of children, all run in
  random order. If each sets the same field, the last one wins. CASP Part 2 assigns treatment this
  way, so a control must list both children, with the wanted one last.
- **Misspelled key.** `Conjuction` joins conditions within a group; the group's `Type` (`If`,
  `OrIf`, `AndIf`) joins groups. The extractor rejects And and Or mixed in one group.
- **Quotas.** Quota conditions are treated as not met, so every treatment stays open. Real
  assignment proportions are therefore not reproduced.
- **Empty pages.** A page whose questions are all hidden is skipped.
- **Fields set by scripts.** Scripts can overwrite embedded data that the flow initializes, such as
  scores starting at -1. Put these in `Session.scriptFields`.
- **IDs.** Choice and column IDs are not in display order and can skip numbers. `ChoiceOrder` and
  `AnswerOrder` mix strings and numbers.
- **Markup by skin.** Element IDs and classes differ between the 2014 skin (`*2014`) and the newer
  one (`*simple`). Take them from captures.
