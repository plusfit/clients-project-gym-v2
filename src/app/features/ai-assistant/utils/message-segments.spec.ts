import { messageSegments } from "./message-segments";

describe("messageSegments", () => {
	it("reads bold, bullets and headings and leaves the rest as text", () => {
		expect(messageSegments("# Hoy\n- El **lunes** a las 8\n* 2 * 3 ** 4")).toEqual([
			{ text: "Hoy", bold: true },
			{ text: "\n• El ", bold: false },
			{ text: "lunes", bold: true },
			{ text: " a las 8\n• 2 * 3 ** 4", bold: false },
		]);
	});

	it("prints a heading that already has bold without asterisks", () => {
		expect(messageSegments("### **Lunes** y **martes**\n- 2 * 3")).toEqual([
			{ text: "Lunes y martes", bold: true },
			{ text: "\n• 2 * 3", bold: false },
		]);
	});

	it("does not interpret HTML", () => {
		const html = '<img src=x onerror="alert(1)">';
		expect(messageSegments(html)).toEqual([{ text: html, bold: false }]);
	});
});
