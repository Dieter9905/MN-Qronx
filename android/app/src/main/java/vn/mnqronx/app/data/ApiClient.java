package vn.mnqronx.app.data;

import androidx.annotation.NonNull;

import java.util.concurrent.TimeUnit;

import okhttp3.OkHttpClient;
import okhttp3.logging.HttpLoggingInterceptor;
import retrofit2.Retrofit;
import retrofit2.converter.gson.GsonConverterFactory;
import vn.mnqronx.app.BuildConfig;

public final class ApiClient {
    private static volatile Retrofit retrofit;
    private static volatile ApiService service;
    private static volatile String cachedBaseUrl;

    private ApiClient() {
    }

    public static ApiService get() {
        String baseUrl = SessionManager.get().getBaseUrl();
        ApiService local = service;
        if (local != null && baseUrl.equals(cachedBaseUrl)) return local;
        synchronized (ApiClient.class) {
            if (service == null || !baseUrl.equals(cachedBaseUrl)) {
                HttpLoggingInterceptor logging = new HttpLoggingInterceptor();
                logging.setLevel(BuildConfig.DEBUG
                        ? HttpLoggingInterceptor.Level.BASIC
                        : HttpLoggingInterceptor.Level.NONE);

                OkHttpClient client = new OkHttpClient.Builder()
                        .addInterceptor(new AuthInterceptor())
                        .addInterceptor(logging)
                        .authenticator(new TokenAuthenticator())
                        .connectTimeout(30, TimeUnit.SECONDS)
                        .readTimeout(45, TimeUnit.SECONDS)
                        .writeTimeout(30, TimeUnit.SECONDS)
                        .build();

                retrofit = new Retrofit.Builder()
                        .baseUrl(baseUrl)
                        .client(client)
                        .addConverterFactory(GsonConverterFactory.create())
                        .build();
                service = retrofit.create(ApiService.class);
                cachedBaseUrl = baseUrl;
            }
            return service;
        }
    }

    public static void reset() {
        synchronized (ApiClient.class) {
            retrofit = null;
            service = null;
            cachedBaseUrl = null;
        }
    }

    @NonNull
    public static String currentBaseUrl() {
        return SessionManager.get().getBaseUrl();
    }
}
