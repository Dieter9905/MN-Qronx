package vn.mnqronx.app.data;

import androidx.annotation.NonNull;

import java.io.IOException;

import okhttp3.Interceptor;
import okhttp3.Request;
import okhttp3.Response;

public class AuthInterceptor implements Interceptor {
    @NonNull
    @Override
    public Response intercept(@NonNull Chain chain) throws IOException {
        SessionManager session = SessionManager.get();
        Request original = chain.request();
        Request.Builder builder = original.newBuilder()
                .header("Accept", "application/json")
                .header("Accept-Language", "vi")
                .header("X-Device-Id", session.getDeviceId());

        String token = session.getAccessToken();
        if (token != null && !token.isEmpty()) {
            builder.header("Authorization", "Bearer " + token);
        }
        String workspace = session.workspaceHeader();
        if (workspace != null) {
            builder.header("X-Workspace", workspace);
        }
        return chain.proceed(builder.build());
    }
}
