import { messageSegments } from "./message-segments";
import { REVEAL_MAX_MS, revealDuration, revealPieces } from "./reveal-pieces";

describe("revealPieces", () => {
	const segments = messageSegments("El **lunes a la tarde** hay lugar:\n- 9:00 a 10:00\n\n¡Dale! 💪🏽 ");

	it("keeps the text and the bold of the message, without raw markers in any partial reply", () => {
		const pieces = revealPieces(segments);
		const textOf = (list: { text: string }[]) => list.map(({ text }) => text).join("");
		expect(textOf(pieces)).toBe(textOf(segments));
		expect(textOf(pieces.filter(({ bold }) => bold))).toBe("lunes a la tarde");
		pieces.forEach((_, count) => expect(textOf(pieces.slice(0, count))).not.toContain("*"));
		expect(pieces.some(({ text }) => text.trim() === "💪🏽")).toBeTrue();
	});

	it("never takes longer than the maximum", () => {
		expect(revealDuration(5000)).toBe(REVEAL_MAX_MS);
		expect(REVEAL_MAX_MS).toBeLessThanOrEqual(1500);
		expect(revealDuration(0)).toBeGreaterThan(0);
	});
});
