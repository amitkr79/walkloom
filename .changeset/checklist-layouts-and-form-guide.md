---
'@walkloom/ui': patch
---

Refactor all 15 built-in checklist themes to style the opened checklist modal/panel layout directly (persistent step numbering in `numbered`, modal header ring in `progress-ring`, condensed modal header pill + single-line rows in `compact`), add header ring/pill hooks in `ChecklistWidget`, omit empty tooltip footers when only `close` is shown, and add `@walkloom/ui/form-guide` (`createFormGuide`) for non-blocking, focus-preserving form field guidance on input/focus.
