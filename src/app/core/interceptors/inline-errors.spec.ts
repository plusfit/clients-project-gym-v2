import { HttpClient, provideHttpClient, withInterceptors } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { ErrorHandlerService } from "@core/services/error-handler.service";
import { UtilsService } from "@core/services/utils.service";
import { GetNewToken, Logout } from "@feature/auth/state/auth.actions";
import { AuthState } from "@feature/auth/state/auth.state";
import { Actions, Store } from "@ngxs/store";
import { EMPTY, of } from "rxjs";
import { authorizeInterceptor } from "./authorize.interceptor";
import { errorInterceptor } from "./error.interceptor";
import { withInlineErrors } from "./inline-errors.context";

describe("inline errors", () => {
	let http: HttpClient;
	let backend: HttpTestingController;
	let store: jasmine.SpyObj<Store>;
	let errorHandler: jasmine.SpyObj<ErrorHandlerService>;
	let expired: Record<string, boolean>;

	beforeEach(() => {
		expired = { access: false, refresh: false };
		store = jasmine.createSpyObj<Store>("Store", ["selectSnapshot", "dispatch"]);
		store.selectSnapshot.and.callFake(((selector: unknown) =>
			selector === AuthState.accessToken ? "access" : "refresh") as never);
		store.dispatch.and.returnValue(of(undefined));
		errorHandler = jasmine.createSpyObj<ErrorHandlerService>("ErrorHandlerService", ["handleError"]);

		TestBed.configureTestingModule({
			providers: [
				provideHttpClient(withInterceptors([authorizeInterceptor, errorInterceptor])),
				provideHttpClientTesting(),
				{ provide: Store, useValue: store },
				{ provide: Actions, useValue: EMPTY },
				{ provide: Router, useValue: jasmine.createSpyObj("Router", ["navigate"]) },
				{ provide: ErrorHandlerService, useValue: errorHandler },
				{
					provide: UtilsService,
					useValue: { isTokenExpired: (token: string) => expired[token], cleanStorage: () => undefined },
				},
			],
		});
		http = TestBed.inject(HttpClient);
		backend = TestBed.inject(HttpTestingController);
	});

	function fail(status: number, inline: boolean): jasmine.Spy {
		const onError = jasmine.createSpy("onError");
		http.get("/x", inline ? { context: withInlineErrors() } : {}).subscribe({ error: onError });
		const request = backend.expectOne("/x");
		if (status === 0) {
			request.error(new ProgressEvent("error"));
		} else {
			request.flush({}, { status, statusText: "error" });
		}
		return onError;
	}

	for (const status of [429, 503, 409, 404, 403, 0]) {
		it(`skips the toast and keeps the session on ${status}`, () => {
			const onError = fail(status, true);

			expect(errorHandler.handleError).not.toHaveBeenCalled();
			expect(store.dispatch).not.toHaveBeenCalled();
			expect(onError).toHaveBeenCalledTimes(1);
		});
	}

	it("still refreshes the token on a 401", () => {
		expired["access"] = true;

		fail(401, true);

		expect(store.dispatch).toHaveBeenCalledOnceWith(jasmine.any(GetNewToken));
	});

	it("refreshes on a connection failure only when the token expired and the device is online", () => {
		expired["access"] = true;
		const onLine = spyOnProperty(navigator, "onLine");

		onLine.and.returnValue(false);
		fail(0, true);
		expect(store.dispatch).not.toHaveBeenCalled();

		onLine.and.returnValue(true);
		fail(0, true);
		expect(store.dispatch).toHaveBeenCalledOnceWith(jasmine.any(GetNewToken));
	});

	it("leaves other requests with the toast and the existing session handling", () => {
		fail(503, false);
		expect(errorHandler.handleError).toHaveBeenCalledTimes(1);
		expect(store.dispatch).not.toHaveBeenCalled();

		fail(0, false);
		expect(errorHandler.handleError).toHaveBeenCalledTimes(2);
		expect(store.dispatch).toHaveBeenCalledOnceWith(jasmine.any(Logout));
	});
});
