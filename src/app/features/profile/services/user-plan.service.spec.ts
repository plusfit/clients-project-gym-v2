import { provideHttpClient } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { Type } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { User } from "@feature/auth/interfaces/user.interface";
import { AuthService } from "@feature/auth/services/auth.service";
import { UpdateUser } from "@feature/auth/state/auth.actions";
import { AuthState } from "@feature/auth/state/auth.state";
import { HomePage } from "@feature/home/pages/home/home.page";
import { HomeState } from "@feature/home/state/home.state";
import { AssignedPlanPage } from "@feature/plans/pages/assigned-plan/assigned-plan.page";
import { UserState } from "@feature/profile/state/user.state";
import { SchedulePageComponent } from "@feature/schedule/pages/schedule-page/schedule.page";
import { ScheduleState } from "@feature/schedule/state/schedule.state";
import { LoadingController, ModalController } from "@ionic/angular/standalone";
import { NgxsModule, Store } from "@ngxs/store";
import { AvailableDays, UserPlanService } from "./user-plan.service";

describe("shared available days", () => {
	let backend: HttpTestingController;
	let service: UserPlanService;

	beforeEach(() => {
		TestBed.configureTestingModule({
			imports: [NgxsModule.forRoot([AuthState, HomeState, ScheduleState, UserState])],
			providers: [
				provideHttpClient(),
				provideHttpClientTesting(),
				provideRouter([]),
				{ provide: AuthService, useValue: {} },
				{ provide: ModalController, useValue: {} },
				{
					provide: LoadingController,
					useValue: { create: async () => ({ present: async () => undefined, dismiss: async () => true }) },
				},
			],
		});
		for (const page of [HomePage, SchedulePageComponent, AssignedPlanPage]) {
			TestBed.overrideComponent(page as Type<unknown>, { set: { template: "", imports: [] } });
		}
		backend = TestBed.inject(HttpTestingController);
		service = TestBed.inject(UserPlanService);
		TestBed.inject(Store).dispatch(new UpdateUser({ _id: "u1" } as User));
	});

	/** Answers every pending request for the user's available days */
	function answer(availableDays: number, userId = "u1"): void {
		for (const request of backend.match((r) => r.url.endsWith(`/clients/available-days/${userId}`))) {
			if (!request.cancelled) {
				request.flush({ success: true, data: { availableDays, totalDays: 30 } });
			}
		}
	}

	async function createPage<T>(page: Type<T>): Promise<T> {
		const fixture = TestBed.createComponent(page);
		fixture.detectChanges();
		await new Promise((resolve) => setTimeout(resolve)); // whenStable() never settles: HomePage runs a clock
		answer(20);
		return fixture.componentInstance;
	}

	function refresh(availableDays: number): void {
		service.getAvailableDays("u1").subscribe();
		answer(availableDays);
	}

	it("publishes each load to every subscriber of that user only", () => {
		const own: (AvailableDays | null)[] = [];
		const other: (AvailableDays | null)[] = [];
		service.availableDays$("u1").subscribe((value) => own.push(value));
		service.availableDays$("u2").subscribe((value) => other.push(value));

		refresh(12);

		expect(own.map((value) => value?.availableDays)).toEqual([undefined, 12]);
		expect(other).toEqual([null]);
	});

	it("keeps the last known value when a load fails or an older response arrives late", () => {
		let current: AvailableDays | null = null;
		service.availableDays$("u1").subscribe((value) => (current = value));
		service.getAvailableDays("u1").subscribe();
		service.getAvailableDays("u1").subscribe();
		const [older, newer] = backend.match((r) => r.url.endsWith("/u1"));
		newer.flush({ success: true, data: { availableDays: 9, totalDays: 30 } });
		older.flush({ success: true, data: { availableDays: 10, totalDays: 30 } });
		service.getAvailableDays("u1").subscribe();
		backend.expectOne((r) => r.url.endsWith("/u1")).flush(null, { status: 500, statusText: "error" });

		expect(current!).toEqual({ availableDays: 9, totalDays: 30 });
	});

	it("uses an older response when the newer load fails", () => {
		let current: AvailableDays | null = null;
		service.availableDays$("u1").subscribe((value) => (current = value));
		service.getAvailableDays("u1").subscribe();
		service.getAvailableDays("u1").subscribe();
		const [older, newer] = backend.match((r) => r.url.endsWith("/u1"));
		newer.flush(null, { status: 500, statusText: "error" });
		older.flush({ success: true, data: { availableDays: 3, totalDays: 30 } });

		expect(current!).toEqual({ availableDays: 3, totalDays: 30 });
	});

	it("updates the schedule page after a refresh from elsewhere", async () => {
		const page = await createPage(SchedulePageComponent);
		expect(page.availableDays).toBe(20);

		refresh(0);

		expect(page.availableDays).toBe(0);
	});

	it("updates the assigned plan page after a refresh from elsewhere", async () => {
		const page = await createPage(AssignedPlanPage);
		expect([page.availableDays, page.totalDays, page.loadingAvailableDays]).toEqual([20, 30, false]);

		refresh(4);

		expect(page.availableDays).toBe(4);
	});

	it("updates the home page and does not bring back a dismissed payment warning", async () => {
		const page = await createPage(HomePage);
		expect([page.availableDays, page.showPaymentWarning]).toEqual([20, false]);

		refresh(5);
		expect([page.availableDays, page.showPaymentWarning]).toEqual([5, true]);

		page.dismissWarning();
		refresh(4);
		expect([page.availableDays, page.showPaymentWarning]).toEqual([4, false]);
	});

	it("reloads the home page value when another client signs in", async () => {
		const page = await createPage(HomePage);
		refresh(5);

		TestBed.inject(Store).dispatch(new UpdateUser({ _id: "u2" } as User));
		expect([page.availableDays, page.showPaymentWarning]).toEqual([null, false]);

		answer(8, "u2");
		expect([page.availableDays, page.showPaymentWarning]).toEqual([8, true]);
	});
});
