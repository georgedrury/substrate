Read AGENTS.md and use the skills in .claude/skills. Work autonomously: nobody will answer questions, so make reasonable choices and carry on.

Build me a small whiteboard app on a 2D canvas, a mini design tool for laying out a mood board. I want to:
- draw rectangles, ellipses and text notes with tools in a floating toolbar (plus select and hand tools)
- select things, drag them around, resize them with handles, and delete them
- pan and zoom the canvas, with zoom controls and a status bar
- a right-hand properties panel for the selection: position, size, rotation, fill colour, stroke, corner radius for rectangles, opacity, and the text for notes
- a left-hand layers list where I can reorder layers, hide them and lock them, and click to select
- undo and redo that covers everything, with keyboard shortcuts for tools, delete, undo, redo and duplicate
- it should remember my board when I reload
- a few starter shapes on the board so it doesn't look empty

It should look polished and feel like a real tool.

- Work only in this folder, and prefer existing Substrate components over writing custom ones.
- Run `npm run build` at the end and fix any errors.
- Report what was built, what was unclear or wrong in Substrate, and anything worked around with custom code.
