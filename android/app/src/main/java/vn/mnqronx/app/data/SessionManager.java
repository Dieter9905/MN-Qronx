package vn.mnqronx.app.data;

import android.content.Context;
import android.content.SharedPreferences;

import com.google.gson.Gson;

import java.util.UUID;

import vn.mnqronx.app.BuildConfig;
import vn.mnqronx.app.data.model.AuthData;
import vn.mnqronx.app.data.model.User;
import vn.mnqronx.app.data.model.Workspace;

public final class SessionManager {
    private static final String PREFS = "mnqronx_session";
    private static final String KEY_ACCESS = "access_token";
    private static final String KEY_REFRESH = "refresh_token";
    private static final String KEY_USER = "user_json";
    private static final String KEY_BASE_URL = "base_url";
    private static final String KEY_DEVICE_ID = "device_id";
    private static final String KEY_WS_ID = "workspace_id";
    private static final String KEY_WS_TYPE = "workspace_type";
    private static final String KEY_WS_NAME = "workspace_name";

    private static SessionManager instance;

    private final SharedPreferences prefs;
    private final Gson gson = new Gson();

    private SessionManager(Context context) {
        prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static synchronized SessionManager get() {
        if (instance == null) {
            throw new IllegalStateException("SessionManager must be initialised in MNQronxApp");
        }
        return instance;
    }

    public static synchronized void init(Context context) {
        if (instance == null) instance = new SessionManager(context);
    }

    public void saveAuth(AuthData data) {
        SharedPreferences.Editor editor = prefs.edit()
                .putString(KEY_ACCESS, data.accessToken)
                .putString(KEY_REFRESH, data.refreshToken);
        if (data.user != null) editor.putString(KEY_USER, gson.toJson(data.user));
        editor.remove(KEY_WS_ID).remove(KEY_WS_TYPE).remove(KEY_WS_NAME);
        editor.apply();
    }

    public void saveAccessToken(String token) {
        prefs.edit().putString(KEY_ACCESS, token).apply();
    }

    public void saveUser(User user) {
        if (user != null) prefs.edit().putString(KEY_USER, gson.toJson(user)).apply();
    }

    public User getUser() {
        String raw = prefs.getString(KEY_USER, null);
        if (raw == null) return null;
        try {
            return gson.fromJson(raw, User.class);
        } catch (Exception e) {
            return null;
        }
    }

    public String getAccessToken() {
        return prefs.getString(KEY_ACCESS, null);
    }

    public String getRefreshToken() {
        return prefs.getString(KEY_REFRESH, null);
    }

    public boolean isLoggedIn() {
        String token = getAccessToken();
        return token != null && !token.isEmpty();
    }

    public void clearAuth() {
        prefs.edit()
                .remove(KEY_ACCESS)
                .remove(KEY_REFRESH)
                .remove(KEY_USER)
                .remove(KEY_WS_ID)
                .remove(KEY_WS_TYPE)
                .remove(KEY_WS_NAME)
                .apply();
    }

    public String getBaseUrl() {
        String raw = prefs.getString(KEY_BASE_URL, BuildConfig.API_BASE_URL);
        return normalizeBaseUrl(raw == null ? BuildConfig.API_BASE_URL : raw);
    }

    public void setBaseUrl(String url) {
        prefs.edit().putString(KEY_BASE_URL, normalizeBaseUrl(url)).apply();
    }

    public static String normalizeBaseUrl(String raw) {
        String url = raw == null ? "" : raw.trim();
        if (url.isEmpty()) url = BuildConfig.API_BASE_URL;
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            url = "https://" + url;
        }
        if (!url.endsWith("/")) url = url + "/";
        return url;
    }

    public String getWebBaseUrl() {
        String base = getBaseUrl();
        int idx = base.indexOf("/api/");
        if (idx > 0) return base.substring(0, idx);
        return base;
    }

    public String getDeviceId() {
        String id = prefs.getString(KEY_DEVICE_ID, null);
        if (id == null || id.isEmpty()) {
            id = "android-" + UUID.randomUUID();
            prefs.edit().putString(KEY_DEVICE_ID, id).apply();
        }
        return id;
    }

    public void setWorkspace(Workspace workspace) {
        if (workspace == null) {
            prefs.edit().remove(KEY_WS_ID).remove(KEY_WS_TYPE).remove(KEY_WS_NAME).apply();
            return;
        }
        prefs.edit()
                .putInt(KEY_WS_ID, workspace.workspaceId)
                .putString(KEY_WS_TYPE, workspace.type)
                .putString(KEY_WS_NAME, workspace.name)
                .apply();
    }

    public int getWorkspaceId() {
        return prefs.getInt(KEY_WS_ID, 0);
    }

    public String getWorkspaceType() {
        return prefs.getString(KEY_WS_TYPE, null);
    }

    public String getWorkspaceName() {
        return prefs.getString(KEY_WS_NAME, null);
    }

    /** Chỉ gửi X-Workspace cho lớp/nhóm; chế độ Cá nhân giữ tương thích dữ liệu cũ. */
    public String workspaceHeader() {
        String type = getWorkspaceType();
        int id = getWorkspaceId();
        if (id > 0 && ("STUDENT".equals(type) || "TEAM".equals(type))) {
            return String.valueOf(id);
        }
        return null;
    }
}
