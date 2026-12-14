// Wonder quiz: the small question round at the end of each scene.
//
// A question is { question, choices[], answer, hint[], explain }. `answer` is
// the index of the right choice and `hint` lists part, effect or flow ids the
// explorer lights up when a child gets it wrong. This module holds the rules
// and the state; src/wonder/main.js draws it. Nothing here touches the DOM.

/**
 * Problems with a scene's quiz, as plain sentences. An empty list means the
 * quiz is sound. `ids` is the set of part, effect and flow ids in the scene,
 * so a hint can never point at something the explorer cannot highlight.
 */
export function quizProblems(quiz, ids = new Set()) {
	const problems = [];
	if (!Array.isArray(quiz) || quiz.length === 0) return ['The quiz has no questions.'];
	quiz.forEach((q, i) => {
		const at = `Question ${i + 1}`;
		if (!q || typeof q.question !== 'string' || !q.question.trim()) problems.push(`${at} has no question text.`);
		const choices = Array.isArray(q?.choices) ? q.choices : [];
		if (choices.length < 2) problems.push(`${at} needs at least two choices.`);
		if (choices.some((c) => typeof c !== 'string' || !c.trim())) problems.push(`${at} has an empty choice.`);
		if (new Set(choices).size !== choices.length) problems.push(`${at} repeats a choice.`);
		if (!Number.isInteger(q?.answer) || q.answer < 0 || q.answer >= choices.length) problems.push(`${at} points at a choice that does not exist.`);
		if (typeof q?.explain !== 'string' || !q.explain.trim()) problems.push(`${at} has no explanation.`);
		for (const id of Array.isArray(q?.hint) ? q.hint : []) {
			if (!ids.has(id)) problems.push(`${at} hints at "${id}", which is not in the scene.`);
		}
	});
	return problems;
}

/**
 * One run through a quiz. A question is scored on the first pick only, so a
 * child can keep trying until they find the right answer without the score
 * pretending they knew it.
 */
export function createQuiz(quiz) {
	const questions = quiz.map((q) => ({ ...q, hint: Array.isArray(q.hint) ? q.hint : [] }));
	let index = 0;
	let score = 0;
	let tries = 0;
	let solved = false;

	return {
		get total() {
			return questions.length;
		},
		get index() {
			return index;
		},
		get score() {
			return score;
		},
		get question() {
			return questions[index] || null;
		},
		get solved() {
			return solved;
		},
		get done() {
			return index >= questions.length;
		},
		/** Pick a choice for the current question. */
		pick(choice) {
			const q = questions[index];
			if (!q || solved) return null;
			const correct = choice === q.answer;
			if (correct && tries === 0) score++;
			tries++;
			if (correct) solved = true;
			return { correct, firstTry: correct && tries === 1, explain: q.explain, hint: correct ? [] : q.hint };
		},
		/** Move on once the current question is solved. */
		next() {
			if (!solved || index >= questions.length) return false;
			index++;
			tries = 0;
			solved = false;
			return true;
		},
		restart() {
			index = 0;
			score = 0;
			tries = 0;
			solved = false;
		},
	};
}

/** A short, kind sentence for the final score. */
export function scoreMessage(score, total) {
	if (total <= 0) return '';
	if (score === total) return `You got all ${total} right on the first try. Amazing!`;
	if (score === 0) return 'Every answer took a little exploring. That is how scientists learn too!';
	return `You got ${score} of ${total} right on the first try, and found the rest by exploring.`;
}
