package vn.mnqronx.app.util;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.view.LayoutInflater;
import android.widget.Toast;

import androidx.appcompat.app.AlertDialog;

import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.google.android.material.textfield.TextInputEditText;

import vn.mnqronx.app.data.ApiClient;
import vn.mnqronx.app.data.SessionManager;
import vn.mnqronx.app.databinding.DialogServerBinding;
import vn.mnqronx.app.ui.auth.LoginActivity;

public final class ServerDialog {
    private ServerDialog() {
    }

    public static void show(Activity activity, Runnable onSaved) {
        DialogServerBinding binding = DialogServerBinding.inflate(LayoutInflater.from(activity));
        SessionManager session = SessionManager.get();
        String current = session.getBaseUrl();
        binding.etServerUrl.setText(current);

        AlertDialog dialog = new MaterialAlertDialogBuilder(activity)
                .setTitle("Máy chủ API")
                .setView(binding.getRoot())
                .setNegativeButton("Hủy", null)
                .setPositiveButton("Lưu", null)
                .create();

        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE)
                .setOnClickListener(v -> {
                    String normalized = normalize(binding.etServerUrl.getText() == null
                            ? "" : binding.etServerUrl.getText().toString());
                    Uri uri = Uri.parse(normalized);
                    if (uri.getHost() == null
                            || (!"http".equals(uri.getScheme()) && !"https".equals(uri.getScheme()))) {
                        binding.tilServerUrl.setError("Địa chỉ máy chủ không hợp lệ");
                        return;
                    }
                    binding.tilServerUrl.setError(null);
                    dialog.dismiss();
                    if (!normalized.equals(current)) {
                        session.setBaseUrl(normalized);
                        ApiClient.reset();
                        if (session.isLoggedIn()) {
                            session.clearAuth();
                            Intent intent = new Intent(activity, LoginActivity.class);
                            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
                            activity.startActivity(intent);
                            Toast.makeText(activity,
                                    "Đã đổi máy chủ. Vui lòng đăng nhập lại.",
                                    Toast.LENGTH_LONG).show();
                        } else if (onSaved != null) {
                            onSaved.run();
                        }
                    }
                }));
        dialog.show();
    }

    private static String normalize(String raw) {
        String value = raw == null ? "" : raw.trim();
        if (value.isEmpty()) return value;
        if (!value.startsWith("http://") && !value.startsWith("https://")) {
            value = "http://" + value;
        }
        if (!value.contains("/api/")) {
            if (!value.endsWith("/")) value += "/";
            value += "api/v1/";
        }
        if (!value.endsWith("/")) value += "/";
        return value;
    }
}
