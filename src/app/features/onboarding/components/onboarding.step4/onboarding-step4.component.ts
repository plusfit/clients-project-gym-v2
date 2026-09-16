import { CommonModule } from '@angular/common';
import { Component, Input, OnInit } from '@angular/core';
import {
  FormBuilder,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonFooter,
  IonIcon,
  IonItem,
  IonLabel,
  IonNav,
  IonCheckbox,
  IonText,
  IonToolbar,
  LoadingController,
  NavController,
  ToastController,
} from '@ionic/angular/standalone';
import { Store } from '@ngxs/store';
import { addIcons } from 'ionicons';
import {
  arrowBack,
  checkmarkOutline,
  documentTextOutline,
} from 'ionicons/icons';
import { UserRole } from '../../../auth/interfaces/user.interface';
import {
  SetOnboardingCompleted,
  UpdateUser,
} from '../../../auth/state/auth.actions';
import { AuthState } from '../../../auth/state/auth.state';
import { UserService } from '../../../profile/services/user.service';
import { OnboardingService } from '../../services/onboarding.service';

@Component({
  selector: 'app-onboarding-step4',
  standalone: true,
  templateUrl: './onboarding-step4.component.html',
  styleUrls: ['./onboarding-step4.component.scss'],
  imports: [
    CommonModule,
    ReactiveFormsModule,
    IonContent,
    IonItem,
    IonLabel,
    IonIcon,
    IonFooter,
    IonToolbar,
    IonButtons,
    IonButton,
    IonText,
    IonCheckbox,
  ],
})
export class OnboardingStep4Component implements OnInit {
  @Input() nav!: IonNav;
  @Input() userData: any;

  form: FormGroup;
  isSubmitting = false;

  constructor(
    private fb: FormBuilder,
    private store: Store,
    private onboardingService: OnboardingService,
    private loadingController: LoadingController,
    private navCtrl: NavController,
    private toastCtrl: ToastController,
    private userService: UserService,
  ) {
    addIcons({
      'arrow-back': arrowBack,
      'checkmark-outline': checkmarkOutline,
      'document-text-outline': documentTextOutline,
    });

    this.form = this.fb.group({
      termsAccepted: [false, Validators.requiredTrue],
    });
  }

  ngOnInit() {}

  async finishOnboarding() {
    if (this.form.valid && !this.isSubmitting) {
      this.isSubmitting = true;

      try {
        const loading = await this.loadingController.create({
          message: 'Finalizando registro...',
          spinner: 'circles',
          cssClass: 'loading-content',
        });
        await loading.present();

        this.assignPlanToUser(loading);
      } catch (error) {
        this.isSubmitting = false;

        const toast = await this.toastCtrl.create({
          message: 'Ocurrió un error inesperado. Por favor, intenta nuevamente.',
          duration: 3000,
          position: 'bottom',
          cssClass: 'custom-toast toast-error',
          buttons: [
            {
              text: 'Reintentar',
              handler: () => {
                this.finishOnboarding();
              },
            },
          ],
        });
        await toast.present();
      }
    } else {
      this.form.markAllAsTouched();

      if (!this.form.valid) {
        const toast = await this.toastCtrl.create({
          message: 'Debes aceptar los términos y condiciones para continuar.',
          duration: 2000,
          position: 'bottom',
          cssClass: 'custom-toast toast-warning',
        });
        await toast.present();
      }
    }
  }

  private assignPlanToUser(loading: HTMLIonLoadingElement) {
    loading.message = 'Asignando plan de entrenamiento...';
    this.onboardingService.assignPlan().subscribe({
      next: async (response) => {
        loading.dismiss();
        this.store.dispatch(new SetOnboardingCompleted());
        let planName = 'Personalizado';
        if (response?.data?.plan) {
          planName = response.data.plan.name || planName;
        } else if (response?.data?.planId) {
          planName = 'Plan Asignado';
        } else if (response?.plan) {
          planName = response.plan.name || planName;
        }
        await this.updateUserStateFromBackend();
        const toast = await this.toastCtrl.create({
          message: `Plan "${planName}" asignado con éxito`,
          duration: 3000,
          position: 'bottom',
          cssClass: 'custom-toast toast-success',
          buttons: [{ text: 'OK', role: 'cancel' }],
        });
        await toast.present();
        this.navigateToPlan();
      },
      error: async () => {
        loading.dismiss();
        this.store.dispatch(new SetOnboardingCompleted());
        await this.updateUserStateFromBackend();
        const toast = await this.toastCtrl.create({
          message: 'No se pudo asignar un plan. Se asignará uno predeterminado.',
          duration: 3000,
          position: 'bottom',
          cssClass: 'custom-toast toast-warning',
          buttons: [{ text: 'OK', role: 'cancel' }],
        });
        await toast.present();
        this.navigateToPlan();
      },
    });
  }

  private async updateUserStateFromBackend() {
    const authUser = this.store.selectSnapshot(AuthState.getUser);
    const userId = authUser?._id;
    if (!userId) return;
    const user = await this.userService.getUser(userId).toPromise();
    if (user) {
      const userInfo = {
        _id: (user.userInfo as any)._id || '',
        ...user.userInfo,
        historyofPathologicalLesions: String(
          user.userInfo.historyofPathologicalLesions,
        ),
        cardiacHistory: String(user.userInfo.cardiacHistory),
        respiratoryHistory: String(user.userInfo.respiratoryHistory),
        surgicalHistory: String(user.userInfo.surgicalHistory),
      };
      const mappedUser = {
        ...user,
        role:
          (user.role as keyof typeof UserRole) in UserRole
            ? UserRole[user.role as keyof typeof UserRole]
            : UserRole.USER,
        userInfo,
      };
      this.store.dispatch(new UpdateUser(mappedUser));
    }
  }

  private navigateToPlan() {
    this.navCtrl.navigateRoot('/cliente/mi-plan', {
      animationDirection: 'forward',
    });
  }

  prevStep() {
    this.nav.pop();
  }

  isInvalid(control: string) {
    const c = this.form.get(control);
    return c?.invalid && c?.touched;
  }
}
