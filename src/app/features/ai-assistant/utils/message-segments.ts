export interface MessageSegment {
	text: string;
	bold: boolean;
}

/**
 * Splits assistant text into plain and bold runs so the template can print it with interpolation.
 * The model's output is never treated as HTML. Bold, bullets and headings are the only markdown read.
 */
export function messageSegments(content: string): MessageSegment[] {
	return content
		.trim()
		.replace(/^[ \t]*[-*][ \t]+/gm, "• ")
		.split(/(^#{1,6}[ \t]+.+$|\*\*[^*\n]+\*\*)/m)
		.filter(Boolean)
		.map((part) => {
			// The whole heading is bold, so the bold inside it adds nothing
			if (/^#{1,6}[ \t]+./.test(part)) {
				return { text: part.replace(/^#+[ \t]+/, "").replace(/\*\*/g, ""), bold: true };
			}
			return /^\*\*[^*\n]+\*\*$/.test(part) ? { text: part.slice(2, -2), bold: true } : { text: part, bold: false };
		});
}
