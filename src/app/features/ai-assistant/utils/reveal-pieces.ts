import { MessageSegment } from "./message-segments";

/** Longest time a reply takes to appear, however long it is */
export const REVEAL_MAX_MS = 1500;
const REVEAL_MIN_MS = 300;
const PIECE_MS = 45;

/** Splits segments already free of markdown into whole words, so a partial reply never shows a raw marker */
export function revealPieces(segments: MessageSegment[]): MessageSegment[] {
	const pieces: MessageSegment[] = [];
	for (const { text, bold } of segments) {
		for (const piece of text.match(/\s*\S+/g) ?? []) pieces.push({ text: piece, bold });
		const trailing = text.match(/\s+$/);
		if (trailing) pieces.push({ text: trailing[0], bold });
	}
	return pieces;
}

export function revealDuration(pieces: number): number {
	return Math.min(REVEAL_MAX_MS, Math.max(REVEAL_MIN_MS, pieces * PIECE_MS));
}
