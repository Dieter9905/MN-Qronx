package vn.mnqronx.app.ui.auth;

import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;

import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;

import java.util.Locale;

import retrofit2.Call;
import retrofit2.Callback;
import retrofit2.Response;
import vn.mnqronx.app.R;
import vn.mnqronx.app.data.ApiClient;
import vn.mnqronx.app.data.ApiUtils;
import vn.mnqronx.app.data.model.ApiResponse;
import vn.mnqronx.app.data.model.Requests;
import vn.mnqronx.app.data.model.User;
import vn.mnqronx.app.databinding.ActivityRegisterBinding;
import vn.mnqronx.app.util.UiUtils;

public class RegisterActivity extends AppCompatActivity {
    private static final int RESEND_SECONDS = 60;

    private ActivityRegisterBinding binding;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private int secondsLeft;
    private boolean codeLoading;
    private boolean registerLoading;

    private final Runnable countdown = new Runnable() {
        @Override
        public void run() {
            if (binding == null) return;
            if (secondsLeft > 0) {
                binding.btnSendCode.setEnabled(false);
                binding.btnSendCode.setText(getString(R.string.resend_code, secondsLeft));
                secondsLeft--;
                handler.postDelayed(this, 1000);
            } else {
                binding.btnSendCode.setEnabled(true);
                binding.btnSendCode.setText(R.string.send_code);
            }
        }
    };

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        UiUtils.edgeToEdge(this);
        binding = ActivityRegisterBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());
        UiUtils.applySystemBarsPadding(binding.getRoot(), true, true);

        binding.toolbar.setNavigationOnClickListener(v -> finish());
        binding.btnSendCode.setOnClickListener(v -> sendCode());
        binding.btnRegister.setOnClickListener(v -> register());
    }

    private void sendCode() {
        if (codeLoading) return;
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
        codeLoading = true;
        binding.btnSendCode.setEnabled(false);
        binding.btnSendCode.setText(R.string.sending);

        ApiClient.get().sendVerificationCode(new Requests.Email(email))
                .enqueue(new Callback<ApiResponse<com.google.gson.JsonObject>>() {
                    @Override
                    public void onResponse(Call<ApiResponse<com.google.gson.JsonObject>> call,
                                           Response<ApiResponse<com.google.gson.JsonObject>> response) {
                        if (isFinishing() || isDestroyed()) return;
                        codeLoading = false;
                        if (response.isSuccessful() && response.body() != null
                                && response.body().success) {
                            UiUtils.message(binding.getRoot(),
                                    messageOf(response.body(), getString(R.string.otp_hint)));
                            binding.etCode.requestFocus();
                            secondsLeft = RESEND_SECONDS;
                            handler.removeCallbacks(countdown);
                            handler.post(countdown);
                        } else {
                            binding.btnSendCode.setEnabled(true);
                            binding.btnSendCode.setText(R.string.send_code);
                            UiUtils.message(binding.getRoot(), errorOf(response));
                        }
                    }

                    @Override
                    public void onFailure(Call<ApiResponse<com.google.gson.JsonObject>> call, Throwable t) {
                        if (isFinishing() || isDestroyed()) return;
                        codeLoading = false;
                        binding.btnSendCode.setEnabled(true);
                        binding.btnSendCode.setText(R.string.send_code);
                        UiUtils.message(binding.getRoot(), ApiUtils.networkMessage(t));
                    }
                });
    }

    private void register() {
        if (registerLoading) return;
        clearErrors();

        String fullName = text(binding.etFullName.getText() == null ? null : binding.etFullName.getText().toString());
        String email = text(binding.etEmail.getText() == null ? null : binding.etEmail.getText().toString());
        String code = text(binding.etCode.getText() == null ? null : binding.etCode.getText().toString());
        String password = text(binding.etPassword.getText() == null ? null : binding.etPassword.getText().toString());
        String confirm = text(binding.etConfirm.getText() == null ? null : binding.etConfirm.getText().toString());
        String invite = text(binding.etInvite.getText() == null ? null : binding.etInvite.getText().toString());

        if (fullName.isEmpty()) {
            binding.tilFullName.setError(getString(R.string.name_required));
            binding.etFullName.requestFocus();
            return;
        }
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
        if (!code.matches("\\d{6}")) {
            binding.tilCode.setError(getString(R.string.otp_invalid));
            binding.etCode.requestFocus();
            return;
        }
        if (password.length() < 6) {
            binding.tilPassword.setError(getString(R.string.password_short));
            binding.etPassword.requestFocus();
            return;
        }
        if (!password.equals(confirm)) {
            binding.tilConfirm.setError(getString(R.string.password_mismatch));
            binding.etConfirm.requestFocus();
            return;
        }

        if (!invite.isEmpty()) {
            invite = invite.toUpperCase(Locale.ROOT);
        } else {
            invite = null;
        }

        UiUtils.hideKeyboard(this);
        setRegisterLoading(true);
        ApiClient.get().register(new Requests.Register(fullName, email, password, code, invite))
                .enqueue(new Callback<ApiResponse<User>>() {
                    @Override
                    public void onResponse(Call<ApiResponse<User>> call,
                                           Response<ApiResponse<User>> response) {
                        if (isFinishing() || isDestroyed()) return;
                        setRegisterLoading(false);
                        if (response.isSuccessful() && response.body() != null
                                && response.body().success) {
                            UiUtils.messageShort(binding.getRoot(), getString(R.string.register_success));
                            Intent intent = LoginActivity.intent(RegisterActivity.this, email);
                            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
                            startActivity(intent);
                            finish();
                        } else {
                            UiUtils.message(binding.getRoot(), errorOf(response));
                        }
                    }

                    @Override
                    public void onFailure(Call<ApiResponse<User>> call, Throwable t) {
                        if (isFinishing() || isDestroyed()) return;
                        setRegisterLoading(false);
                        UiUtils.message(binding.getRoot(), ApiUtils.networkMessage(t));
                    }
                });
    }

    private void setRegisterLoading(boolean value) {
        registerLoading = value;
        UiUtils.setLoading(binding.btnRegister, binding.progressRegister, value,
                getString(R.string.registering), getString(R.string.register));
        binding.btnSendCode.setEnabled(!value && secondsLeft <= 0);
    }

    private void clearErrors() {
        binding.tilFullName.setError(null);
        binding.tilEmail.setError(null);
        binding.tilCode.setError(null);
        binding.tilPassword.setError(null);
        binding.tilConfirm.setError(null);
        binding.tilInvite.setError(null);
    }

    private String errorOf(Response<?> response) {
        if (response.body() instanceof ApiResponse) {
            ApiResponse<?> body = (ApiResponse<?>) response.body();
            String message = messageOf(body, null);
            if (!TextUtils.isEmpty(message)) return message;
        }
        return response.isSuccessful() ? getString(R.string.unknown_error) : ApiUtils.errorMessage(response);
    }

    private static String messageOf(ApiResponse<?> body, String fallback) {
        return body != null && !TextUtils.isEmpty(body.message) ? body.message : fallback;
    }

    private static String text(String value) {
        return value == null ? "" : value.trim();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacks(countdown);
        super.onDestroy();
    }
}
