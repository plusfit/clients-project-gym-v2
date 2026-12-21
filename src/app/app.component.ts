import { Component, OnInit, inject } from "@angular/core";
import { PushService } from "@core/services/push.service";
import { RecaptchaService } from "@core/services/recaptcha.service";
import { environment } from "@environments/environment";
import { IonApp, IonRouterOutlet } from "@ionic/angular/standalone";
import { SplashScreenComponent } from "@shared/components/splash-screen/splash-screen.component";

@Component({
	selector: "app-root",
	templateUrl: "app.component.html",
	standalone: true,
	imports: [IonApp, IonRouterOutlet, SplashScreenComponent],
})
export class AppComponent implements OnInit {
	private readonly pushService = inject(PushService);

	constructor(private recaptchaService: RecaptchaService) { }

	ngOnInit(): void {
		// Inicializar reCAPTCHA con la site key
		this.recaptchaService.init(environment.recaptcha.siteKey);

		// Re-registra el token si ya estaba activo: los navegadores lo rotan y el
		// backend necesita el vigente. Nunca pide permiso por su cuenta.
		void this.pushService.refreshOnStartup();
	}
}
