export type FeedbackCategory = "facilities" | "class_coach" | "routine" | "cleaning" | "environment" | "other";

export type FeedbackStatus = "new" | "read" | "resolved" | string;

export interface CreateFeedbackPayload {
	category: FeedbackCategory;
	rating?: number;
	comment?: string;
	anonymous?: boolean;
}

export interface Feedback {
	id: string;
	category: FeedbackCategory;
	rating?: number;
	comment?: string;
	anonymous: boolean;
	status: FeedbackStatus;
	createdAt: string;
}

export interface CreateFeedbackResponse {
	success: boolean;
	data: {
		success: boolean;
		message: string;
		data: Feedback;
	};
}

export interface FeedbackCategoryOption {
	value: FeedbackCategory;
	label: string;
}

export const FEEDBACK_CATEGORIES: FeedbackCategoryOption[] = [
	{ value: "facilities", label: "Instalaciones" },
	{ value: "class_coach", label: "Clase / Coach" },
	{ value: "routine", label: "Rutina" },
	{ value: "cleaning", label: "Limpieza" },
	{ value: "environment", label: "Ambiente" },
	{ value: "other", label: "Otro" },
];

export const FEEDBACK_COMMENT_MAX_LENGTH = 1000;
export const FEEDBACK_OTHER_COMMENT_MIN_LENGTH = 10;
