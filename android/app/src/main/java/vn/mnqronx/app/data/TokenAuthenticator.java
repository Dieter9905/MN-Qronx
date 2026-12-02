package vn.mnqronx.app.data;

import android.content.Context;
import android.content.Intent;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.google.gson.Gson;
import com.google.gson.reflect.TypeToken;

import java.io.IOException;
import java.lang.reflect.Type;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.Route;
import vn.mnqronx.app.MNQronxApp;
import vn.mnqronx.app.data.model.ApiResponse;
import vn.mnqronx.app.data.model.RefreshData;
import vn.mnqronx.app.data.model.Requests;
import vn.mnqronx.app.ui.auth.LoginActivity;

public class TokenAuthenticator implements okhttp3.Authenticator {
    private static final Object LOCK = new Object();
    private static final AtomicBoolean EXPIRED_NOTIFIED = new AtomicBoolean(false);
    private static final MediaType JSON = MediaType.get("application/json; charset=utf-8");
    private static final Type REFRESH_TYPE =
            new TypeToken<ApiResponse<RefreshData>>() { }.getType();

    private final OkHttpClient refreshClient = new OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .writeTimeout(20, TimeUnit.SECONDS)
            .build();
    private final Gson gson = new Gson();

    public static void resetSessionFlag() {
        EXPIRED_NOTIFIED.set(false);
    }

    @Nullable
    @Override
    public Request authenticate(@Nullable Route route, @NonNull Response response) throws IOException {
        String path = response.request().url().encodedPath();
        if (path.endsWith("/auth/login") || path.endsWith("/auth/refresh-token")
                || path.endsWith("/auth/register")) {
            return null;
        }
        if (responseCount(response) >= 2) {
            return null;
        }

        String requestToken = response.request().header("Authorization");
        synchronized (LOCK) {
            SessionManager session = SessionManager.get();
            String current = session.getAccessToken();
            if (current == null || current.isEmpty()) {
                notifyExpired();
                return null;
            }
            String expected = "Bearer " + current;
            if (requestToken != null && !requestToken.equals(expected)) {
                return response.request().newBuilder().header("Authorization", expected).build();
            }

            String newToken = requestNewToken(session);
            if (newToken != null) {
                return response.request().newBuilder()
                        .header("Authorization", "Bearer " + newToken)
                        .build();
            }
            notifyExpired();
            return null;
        }
    }

    @Nullable
    private String requestNewToken(SessionManager session) {
        String refresh = session.getRefreshToken();
        if (refresh == null || refresh.isEmpty()) return null;

        Requests.RefreshToken payload = new Requests.RefreshToken(refresh);
        String url = session.getBaseUrl() + "auth/refresh-token";
        Request request = new Request.Builder()
                .url(url)
                .post(RequestBody.create(gson.toJson(payload), JSON))
                .header("Accept", "application/json")
                .build();
        try (Response response = refreshClient.newCall(request).execute()) {
            if (!response.isSuccessful() || response.body() == null) return null;
            ApiResponse<RefreshData> body = gson.fromJson(response.body().string(), REFRESH_TYPE);
            if (body == null || !body.success || body.data == null
                    || body.data.accessToken == null || body.data.accessToken.isEmpty()) {
                return null;
            }
            session.saveAccessToken(body.data.accessToken);
            EXPIRED_NOTIFIED.set(false);
            return body.data.accessToken;
        } catch (Exception e) {
            return null;
        }
    }

    private static int responseCount(Response response) {
        int result = 1;
        Response parent = response.priorResponse();
        while (parent != null) {
            result++;
            parent = parent.priorResponse();
        }
        return result;
    }

    private static void notifyExpired() {
        if (!EXPIRED_NOTIFIED.compareAndSet(false, true)) return;
        SessionManager.get().clearAuth();
        Context context = MNQronxApp.getContext();
        Intent intent = new Intent(context, LoginActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        intent.putExtra(LoginActivity.EXTRA_SESSION_EXPIRED, true);
        context.startActivity(intent);
    }
}
