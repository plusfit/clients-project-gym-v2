import { HttpErrorResponse } from "@angular/common/http";
import { Component, DestroyRef, OnInit, inject } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, ValidatorFn, Validators } from "@angular/forms";
import { Router } from "@angular/router";
import {
	IonButton,
	IonContent,
	IonIcon,
	IonNote,
	IonSelect,
	IonSelectOption,
	IonSpinner,
	IonTextarea,
	IonToggle,
} from "@ionic/angular/standalone";
import { AppHeaderComponent } from "@shared/components/app-header/app-header.component";
import { ToastService } from "@shared/services/toast.service";
import { addIcons } from "ionicons";
import { chatbubbleEllipsesOutline, sendOutline, star, starOutline } from "ionicons/icons";
import { finalize } from "rxjs";
import {
	CreateFeedbackPayload,
	FEEDBACK_CATEGORIES,
	FEEDBACK_COMMENT_MAX_LENGTH,
	FEEDBACK_OTHER_COMMENT_MIN_LENGTH,
	FeedbackCategory,
} from "./interfaces/feedback.interface";
import { FeedbackService } from "./services/feedback.service";

/** Valida longitud mínima ignorando espacios al inicio y al final */
function trimmedMinLength(min: number): ValidatorFn {
	return (control: AbstractControl): ValidationErrors | null => {
		const value = ((control.value as string | null) ?? "").trim();
		if (!value) return null; // de eso se encarga Validators.required
		return value.length < min ? { minlength: { requiredLength: min, actualLength: value.length } } : null;
	};
}

/** Requerido ignorando espacios */
const trimmedRequired: ValidatorFn = (control: AbstractControl): ValidationErrors | null =>
	((control.value as string | null) ?? "").trim() ? null : { required: true };

@Component({
	selector: "app-feedback",
	templateUrl: "feedback.page.html",
	styleUrls: ["feedback.page.scss"],
	imports: [
		ReactiveFormsModule,
		IonContent,
		IonSelect,
		IonSelectOption,
		IonButton,
		IonIcon,
		IonTextarea,
		IonToggle,
		IonSpinner,
		IonNote,
		AppHeaderComponent,
	],
})
export class FeedbackPage implements OnInit {
	private fb = inject(FormBuilder);
	private feedbackService = inject(FeedbackService);
	private toastService = inject(ToastService);
	private router = inject(Router);
	private destroyRef = inject(DestroyRef);

	readonly categories = FEEDBACK_CATEGORIES;
	readonly stars = [1, 2, 3, 4, 5];
	readonly maxLength = FEEDBACK_COMMENT_MAX_LENGTH;
	readonly otherMinLength = FEEDBACK_OTHER_COMMENT_MIN_LENGTH;

	isSending = false;

	form = this.fb.group({
		category: this.fb.control<FeedbackCategory | null>(null, Validators.required),
		rating: this.fb.control<number | null>(null, [Validators.required, Validators.min(1), Validators.max(5)]),
		comment: this.fb.control<string>("", { nonNullable: true, validators: [Validators.maxLength(FEEDBACK_COMMENT_MAX_LENGTH)] }),
		anonymous: this.fb.control<boolean>(false, { nonNullable: true }),
	});

	constructor() {
		addIcons({ star, starOutline, sendOutline, chatbubbleEllipsesOutline });
	}

	ngOnInit(): void {
		this.form.controls.category.valueChanges
			.pipe(takeUntilDestroyed(this.destroyRef))
			.subscribe((category) => this.applyCategoryRules(category));
	}

	get isOther(): boolean {
		return this.form.controls.category.value === "other";
	}

	get commentLength(): number {
		return this.form.controls.comment.value?.length ?? 0;
	}

	get rating(): number {
		return this.form.controls.rating.value ?? 0;
	}

	setRating(value: number): void {
		this.form.controls.rating.setValue(value);
		this.form.controls.rating.markAsTouched();
	}

	/**
	 * Si la categoría es "Otro" no se califica y el comentario pasa a ser obligatorio.
	 * Para el resto, la calificación es obligatoria y el comentario opcional.
	 */
	private applyCategoryRules(category: FeedbackCategory | null): void {
		const { rating, comment } = this.form.controls;

		if (category === "other") {
			rating.clearValidators();
			rating.setValue(null);
			comment.setValidators([
				trimmedRequired,
				trimmedMinLength(FEEDBACK_OTHER_COMMENT_MIN_LENGTH),
				Validators.maxLength(FEEDBACK_COMMENT_MAX_LENGTH),
			]);
		} else {
			rating.setValidators([Validators.required, Validators.min(1), Validators.max(5)]);
			comment.setValidators([Validators.maxLength(FEEDBACK_COMMENT_MAX_LENGTH)]);
		}

		rating.updateValueAndValidity();
		comment.updateValueAndValidity();
	}

	submit(): void {
		if (this.form.invalid || this.isSending) {
			this.form.markAllAsTouched();
			return;
		}

		const { category, rating, comment, anonymous } = this.form.getRawValue();
		if (!category) return;

		const trimmedComment = comment.trim();
		const payload: CreateFeedbackPayload = { category, anonymous };
		if (category !== "other" && rating) {
			payload.rating = rating;
		}
		if (trimmedComment) {
			payload.comment = trimmedComment;
		}

		this.isSending = true;
		this.feedbackService
			.create(payload)
			.pipe(finalize(() => (this.isSending = false)))
			.subscribe({
				next: () => {
					this.toastService.showSuccess("¡Gracias! Recibimos tu sugerencia");
					this.resetForm();
					this.router.navigate(["/cliente/perfil"]);
				},
				error: (error: unknown) => {
					// Los errores HTTP (ej. límite de 3 por día) ya los muestra el errorInterceptor
					// global con el mensaje del backend; acá cubrimos el resto para no duplicar toasts.
					if (!(error instanceof HttpErrorResponse)) {
						const message =
							error instanceof Error && error.message
								? error.message
								: "No pudimos enviar tu sugerencia. Probá de nuevo en un rato.";
						this.toastService.showError(message);
					}
				},
			});
	}

	private resetForm(): void {
		this.form.reset({ category: null, rating: null, comment: "", anonymous: false });
		this.applyCategoryRules(null);
	}
}
