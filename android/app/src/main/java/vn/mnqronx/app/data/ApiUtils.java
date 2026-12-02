package vn.mnqronx.app.data;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.IOException;

import okhttp3.ResponseBody;
import retrofit2.Response;

public final class ApiUtils {
    private ApiUtils() {
    }

    public static String errorMessage(Response<?> response) {
        if (response == null) return "Máy chủ không phản hồi.";
        ResponseBody body = response.errorBody();
        if (body != null) {
            try {
                String raw = body.string();
                JsonObject json = JsonParser.parseString(raw).getAsJsonObject();
                if (json.has("message") && !json.get("message").isJsonNull()) {
                    String message = json.get("message").getAsString();
                    if (message != null && !message.trim().isEmpty()) return message;
                }
            } catch (Exception ignored) {
                // Body không phải JSON - trả về thông báo mặc định bên dưới.
            }
        }
        return "Máy chủ trả về lỗi (" + response.code() + ").";
    }

    public static String networkMessage(Throwable throwable) {
        if (throwable instanceof IOException) {
            return "Không kết nối được máy chủ. Kiểm tra mạng và thử lại.";
        }
        String message = throwable == null ? null : throwable.getMessage();
        return message == null || message.trim().isEmpty()
                ? "Đã có lỗi xảy ra. Vui lòng thử lại."
                : message;
    }

    public static String bodyMessage(ApiResponseLike like, String fallback) {
        if (like == null || like.getMessage() == null || like.getMessage().trim().isEmpty()) {
            return fallback;
        }
        return like.getMessage();
    }

    public static String string(JsonObject object, String key) {
        if (object == null || !object.has(key) || object.get(key).isJsonNull()) return null;
        try {
            String value = object.get(key).getAsString();
            return value == null || value.trim().isEmpty() ? null : value;
        } catch (Exception e) {
            return null;
        }
    }

    public static int integer(JsonObject object, String key, int fallback) {
        if (object == null || !object.has(key) || object.get(key).isJsonNull()) return fallback;
        try {
            return object.get(key).getAsInt();
        } catch (Exception e) {
            return fallback;
        }
    }

    /** Cho phép dùng chung helper với mọi ApiResponse<T>. */
    public interface ApiResponseLike {
        String getMessage();
    }
}
