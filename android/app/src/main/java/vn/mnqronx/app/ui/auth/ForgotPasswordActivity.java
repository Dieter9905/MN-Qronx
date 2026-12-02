package vn.mnqronx.app.ui.auth;

import android.content.Intent;
import android.os.Bundle;
import android.text.TextUtils;

import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;

import com.google.gson.JsonObject;

import retrofit2.Call;
import retrofit2.Callback;
import retrofit2.Response;
import vn.mnqronx.app.R;
import vn.mnqronx.app.data.ApiClient;
import vn.mnqronx.app.data.ApiUtils;
import vn.mnqronx.app.data.SessionManager;
import vn.mnqronx.app.data.model.ApiResponse;
import vn.mnqronx.app.data.model.Requests;
import vn.mnqronx.app.databinding.ActivityForgotPasswordBinding;
import vn.mnqronx.app.util.UiUtils;

public class ForgotPasswordActivity extends AppCompatActivity {
    private ActivityForgotPasswordBinding binding;
    private boolean sending;
    private boolean resetting;

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        UiUtils.edgeToEdge(this);
        binding = ActivityForgotPasswordBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());
        UiUtils.applySystemBarsPadding(binding.getRoot(), true, true);

        binding.toolbar.setNavigationOnClickListener(v -> finish());
        binding.tilToken.setHelperText(getString(R.string.reset_token_help));
        binding.btnSendReset.setOnClickListener(v -> sendResetLink());
        binding.btnOpenWeb.setOnClickListener(v -> UiUtils.openUrl(this,
                SessionManager.get().getWebBaseUrl() + "/reset-password"));
        binding.btnReset.setOnClickListener(v -> resetPassword());
    }

    private void sendResetLink() {
        if (sending) return;
        binding.tilEmail.setError(null);
        String email = text(binding.etEmail.getText() == null ? null : binding.etEmail.getText().toString());
        if (email.isEmpty()) {
            binding.tilEmail.setError(getString(R.string.email_required));
            binding.etEmail.requestFocus();
            return;
        }
        if (!UiUtils.validEmail(email)) {
            binding.tilEmail.setError(getString(R.string.email_invalid));
            binding.etEmail.requestFocus();
            return;
        }

        UiUtils.hideKeyboard(this);
        sending = true;
        UiUtils.setLoading(binding.btnSendReset, binding.progressSend, true,
                getString(R.string.sending), getString(R.string.send_reset_link));
        binding.btnOpenWeb.setEnabled(false);

        ApiClient.get().forgotPassword(new Requests.Email(email))
                .enqueue(new Callback<ApiResponse<JsonObject>>() {
                    @Override
                    public void onResponse(Call<ApiResponse<JsonObject>> call,
                                           Response<ApiResponse<JsonObject>> response) {
                        if (isFinishing() || isDestroyed()) return;
                        finishSending();
                        if (response.isSuccessful() && response.body() != null
                                && response.body().success) {
                            String message = !TextUtils.isEmpty(response.body().message)
                                    ? response.body().message
                                    : getString(R.string.reset_link_sent);
                            UiUtils.message(binding.getRoot(), message);
                        } else {
                            UiUtils.message(binding.getRoot(), errorOf(response));
                        }
                    }

                    @Override
                    public void onFailure(Call<ApiResponse<JsonObject>> call, Throwable t) {
                        if (isFinishing() || isDestroyed()) return;
                        finishSending();
                        UiUtils.message(binding.getRoot(), ApiUtils.networkMessage(t));
                    }
                });
    }

    private void finishSending() {
        sending = false;
        if (binding == null) return;
        UiUtils.setLoading(binding.btnSendReset, binding.progressSend, false,
                getString(R.string.sending), getString(R.string.send_reset_link));
        binding.btnOpenWeb.setEnabled(true);
    }

    private void resetPassword() {
        if (resetting) return;
        binding.tilToken.setError(null);
        binding.tilNewPassword.setError(null);
        binding.tilConfirm.setError(null);

        String token = text(binding.etToken.getText() == null ? null : binding.etToken.getText().toString());
        String password = text(binding.etNewPassword.getText() == null ? null : binding.etNewPassword.getText().toString());
        String confirm = text(binding.etConfirm.getText() == null ? null : binding.etConfirm.getText().toString());

        if (token.isEmpty()) {
            binding.tilToken.setError(getString(R.string.token_required));
            binding.etToken.requestFocus();
            return;
        }
        if (password.length() < 6) {
            binding.tilNewPassword.setError(getString(R.string.password_short));
            binding.etNewPassword.requestFocus();
            return;
        }
        if (!password.equals(confirm)) {
            binding.tilConfirm.setError(getString(R.string.password_mismatch));
            binding.etConfirm.requestFocus();
            return;
        }

        UiUtils.hideKeyboard(this);
        resetting = true;
        binding.btnReset.setEnabled(false);
        binding.btnReset.setText(R.string.loading);

        ApiClient.get().resetPassword(new Requests.ResetPassword(token, password))
                .enqueue(new Callback<ApiResponse<Object>>() {
                    @Override
                    public void onResponse(Call<ApiResponse<Object>> call,
                                           Response<ApiResponse<Object>> response) {
                        if (isFinishing() || isDestroyed()) return;
                        finishResetting();
                        if (response.isSuccessful() && response.body() != null
                                && response.body().success) {
                            UiUtils.messageShort(binding.getRoot(), getString(R.string.reset_success));
                            String email = text(binding.etEmail.getText() == null
                                    ? null : binding.etEmail.getText().toString());
                            Intent intent = LoginActivity.intent(ForgotPasswordActivity.this, email);
                            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
                            startActivity(intent);
                            finish();
                        } else {
                            UiUtils.message(binding.getRoot(), errorOf(response));
                        }
                    }

                    @Override
                    public void onFailure(Call<ApiResponse<Object>> call, Throwable t) {
                        if (isFinishing() || isDestroyed()) return;
                        finishResetting();
                        UiUtils.message(binding.getRoot(), ApiUtils.networkMessage(t));
                    }
                });
    }

    private void finishResetting() {
        resetting = false;
        if (binding == null) return;
        binding.btnReset.setEnabled(true);
        binding.btnReset.setText(R.string.reset_password);
    }

    private String errorOf(Response<?> response) {
        if (response.body() instanceof ApiResponse) {
            ApiResponse<?> body = (ApiResponse<?>) response.body();
            if (!TextUtils.isEmpty(body.message)) return body.message;
        }
        return response.isSuccessful() ? getString(R.string.unknown_error) : ApiUtils.errorMessage(response);
    }

    private static String text(String value) {
        return value == null ? "" : value.trim();
    }
}
