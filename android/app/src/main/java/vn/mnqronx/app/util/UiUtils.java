package vn.mnqronx.app.util;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.text.TextUtils;
import android.util.Patterns;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.app.Activity;

import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;

import com.google.android.material.button.MaterialButton;
import com.google.android.material.snackbar.Snackbar;

import java.util.Locale;

import vn.mnqronx.app.R;

public final class UiUtils {
    private UiUtils() {
    }

    public static int dp(Context context, float value) {
        return Math.round(value * context.getResources().getDisplayMetrics().density);
    }

    /** Cho phép nội dung vẽ dưới thanh hệ thống (bắt buộc từ Android 15 với targetSdk 35+). */
    public static void edgeToEdge(Activity activity) {
        WindowCompat.setDecorFitsSystemWindows(activity.getWindow(), false);
    }

    /**
     * Cộng thêm khoảng an toàn của thanh trạng thái / thanh điều hướng vào padding gốc.
     * Gọi một lần sau setContentView; padding gốc được giữ nguyên khi insets đổi (xoay màn hình).
     */
    public static void applySystemBarsPadding(View view, boolean top, boolean bottom) {
        if (view == null) return;
        int baseLeft = view.getPaddingLeft();
        int baseTop = view.getPaddingTop();
        int baseRight = view.getPaddingRight();
        int baseBottom = view.getPaddingBottom();
        ViewCompat.setOnApplyWindowInsetsListener(view, (v, windowInsets) -> {
            Insets bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars());
            v.setPadding(
                    baseLeft + bars.left,
                    baseTop + (top ? bars.top : 0),
                    baseRight + bars.right,
                    baseBottom + (bottom ? bars.bottom : 0)
            );
            return windowInsets;
        });
        ViewCompat.requestApplyInsets(view);
    }

    public static void message(View anchor, String text) {
        if (anchor == null || text == null || text.trim().isEmpty()) return;
        Snackbar.make(anchor, text, Snackbar.LENGTH_LONG).show();
    }

    public static void messageShort(View anchor, String text) {
        if (anchor == null || text == null) return;
        Snackbar.make(anchor, text, Snackbar.LENGTH_SHORT).show();
    }

    public static void hideKeyboard(Activity activity) {
        View focus = activity.getCurrentFocus();
        if (focus == null) return;
        InputMethodManager imm = (InputMethodManager) activity.getSystemService(Context.INPUT_METHOD_SERVICE);
        if (imm != null) imm.hideSoftInputFromWindow(focus.getWindowToken(), 0);
    }

    public static String initial(String name) {
        if (name == null) return "?";
        String trimmed = name.trim();
        if (trimmed.isEmpty()) return "?";
        int end = trimmed.offsetByCodePoints(0, 1);
        return trimmed.substring(0, end).toUpperCase(new Locale("vi", "VN"));
    }

    public static String firstName(String fullName) {
        if (fullName == null) return "bạn";
        String[] parts = fullName.trim().split("\\s+");
        if (parts.length == 0) return "bạn";
        return parts[parts.length - 1];
    }

    public static int color(String hex, int fallback) {
        if (hex == null || hex.trim().isEmpty()) return fallback;
        try {
            return Color.parseColor(hex.trim());
        } catch (Exception e) {
            return fallback;
        }
    }

    public static String normalizeHex(String hex, String fallback) {
        if (hex == null) return fallback;
        String value = hex.trim();
        if (value.isEmpty()) return fallback;
        if (!value.startsWith("#")) value = "#" + value;
        if (!value.matches("#[0-9a-fA-F]{6}")) return fallback;
        return value.toUpperCase(new Locale("vi", "VN"));
    }

    public static GradientDrawable rounded(int color, Context context, float radiusDp) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setShape(GradientDrawable.RECTANGLE);
        drawable.setColor(color);
        drawable.setCornerRadius(dp(context, radiusDp));
        return drawable;
    }

    public static GradientDrawable pill(int color, int alpha) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setShape(GradientDrawable.RECTANGLE);
        drawable.setCornerRadius(1000f);
        drawable.setColor(Color.argb(alpha, Color.red(color), Color.green(color), Color.blue(color)));
        return drawable;
    }

    public static GradientDrawable circle(int color) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setShape(GradientDrawable.OVAL);
        drawable.setColor(color);
        return drawable;
    }

    public static void statusPill(Context context, android.widget.TextView view, String status) {
        int text;
        int bg;
        switch (status == null ? "TODO" : status) {
            case "COMPLETED":
                text = ContextCompat.getColor(context, R.color.success);
                bg = ContextCompat.getColor(context, R.color.success_soft);
                break;
            case "IN_PROGRESS":
                text = ContextCompat.getColor(context, R.color.warning);
                bg = ContextCompat.getColor(context, R.color.warning_soft);
                break;
            case "CANCELLED":
                text = ContextCompat.getColor(context, R.color.danger);
                bg = ContextCompat.getColor(context, R.color.danger_soft);
                break;
            default:
                text = ContextCompat.getColor(context, R.color.text_secondary);
                bg = ContextCompat.getColor(context, R.color.surface_alt);
                break;
        }
        view.setText(statusLabel(status));
        view.setTextColor(text);
        view.setBackground(rounded(bg, context, 50f));
    }

    public static void priorityPill(Context context, android.widget.TextView view, String priority) {
        int color = priorityColor(context, priority);
        view.setText(priorityLabel(priority));
        view.setTextColor(color);
        view.setBackground(pill(color, 30));
    }

    public static int priorityColor(Context context, String priority) {
        switch (priority == null ? "MEDIUM" : priority) {
            case "LOW":
                return ContextCompat.getColor(context, R.color.success);
            case "HIGH":
                return ContextCompat.getColor(context, R.color.orange);
            case "URGENT":
                return ContextCompat.getColor(context, R.color.danger);
            default:
                return ContextCompat.getColor(context, R.color.warning);
        }
    }

    public static int statusColor(Context context, String status) {
        switch (status == null ? "TODO" : status) {
            case "COMPLETED":
                return ContextCompat.getColor(context, R.color.success);
            case "IN_PROGRESS":
                return ContextCompat.getColor(context, R.color.warning);
            case "CANCELLED":
                return ContextCompat.getColor(context, R.color.danger);
            default:
                return ContextCompat.getColor(context, R.color.text_secondary);
        }
    }

    public static String statusLabel(String status) {
        if ("COMPLETED".equals(status)) return "Hoàn thành";
        if ("IN_PROGRESS".equals(status)) return "Đang làm";
        if ("CANCELLED".equals(status)) return "Đã hủy";
        return "Chưa làm";
    }

    public static String priorityLabel(String priority) {
        if ("LOW".equals(priority)) return "Thấp";
        if ("HIGH".equals(priority)) return "Cao";
        if ("URGENT".equals(priority)) return "Khẩn cấp";
        return "Trung bình";
    }

    public static String repeatLabel(String repeatType) {
        if ("DAILY".equals(repeatType)) return "Hằng ngày";
        if ("WEEKLY".equals(repeatType)) return "Hằng tuần";
        if ("MONTHLY".equals(repeatType)) return "Hằng tháng";
        return "Không lặp";
    }

    public static void setLoading(MaterialButton button, View progress,
                                  boolean loading, String loadingText, String normalText) {
        if (button != null) {
            button.setEnabled(!loading);
            button.setText(loading ? loadingText : normalText);
        }
        if (progress != null) progress.setVisibility(loading ? View.VISIBLE : View.GONE);
    }

    public static void copy(Context context, String label, String value) {
        if (value == null) return;
        ClipboardManager manager = (ClipboardManager) context.getSystemService(Context.CLIPBOARD_SERVICE);
        if (manager != null) manager.setPrimaryClip(ClipData.newPlainText(label, value));
    }

    public static void openUrl(Context context, String url) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            context.startActivity(intent);
        } catch (Exception ignored) {
        }
    }

    public static boolean validEmail(String value) {
        return !TextUtils.isEmpty(value) && Patterns.EMAIL_ADDRESS.matcher(value).matches();
    }
}
