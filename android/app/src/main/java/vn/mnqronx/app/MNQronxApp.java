package vn.mnqronx.app;

import android.app.Application;
import android.content.Context;

import vn.mnqronx.app.data.SessionManager;

public class MNQronxApp extends Application {
    private static Context context;

    @Override
    public void onCreate() {
        super.onCreate();
        context = this;
        SessionManager.init(this);
    }

    public static Context getContext() {
        return context;
    }
}
