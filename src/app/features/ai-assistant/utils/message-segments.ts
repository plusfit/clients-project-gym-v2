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
		.replace(/^#{1,6}[ \t]+(.+)$/gm, "**$1**")
		.split(/(\*\*[^*\n]+\*\*)/)
		.filter(Boolean)
		.map((part) =>
			/^\*\*[^*\n]+\*\*$/.test(part) ? { text: part.slice(2, -2), bold: true } : { text: part, bold: false },
		);
}
