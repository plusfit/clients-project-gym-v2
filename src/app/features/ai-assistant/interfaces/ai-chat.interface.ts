export type AiFeedback = "up" | "down";

export type AiActionStatus = "pending" | "confirmed" | "cancelled" | "expired" | "failed";

export interface AiOperation {
	type: "enroll" | "unenroll";
	scheduleId: string;
	summary: string;
}

export interface AiPendingAction {
	id: string;
	status: AiActionStatus;
	operations: AiOperation[];
	/** ISO date */
	expiresAt: string;
	resultSummary?: string;
}

export interface AiMessage {
	id: string;
	role: "user" | "assistant";
	content: string;
	/** ISO date */
	createdAt: string;
	feedback?: AiFeedback;
	pendingAction?: AiPendingAction;
}

export interface AiUsage {
	used: number;
	limit: number;
	remaining: number;
}

export interface AiHistory {
	assistantName: string;
	messages: AiMessage[];
	usage: AiUsage;
}

export type AiChatReply = { message: AiMessage; usage: AiUsage };
export type AiResetResult = Pick<AiHistory, "messages" | "usage">;
export type AiConfirmResult = { action: AiPendingAction; message: AiMessage };

export const AI_MESSAGE_MAX_LENGTH = 1000;
export const AI_DEFAULT_ASSISTANT_NAME = "Asistente Plusfit";
/** Ids of the messages shown before the server answers */
export const AI_LOCAL_MESSAGE_PREFIX = "local-";
