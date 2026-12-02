package vn.mnqronx.app.ui.auth;

import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.text.TextUtils;
import android.view.View;
import android.view.inputmethod.EditorInfo;

import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;

import retrofit2.Call;
import retrofit2.Callback;
import retrofit2.Response;
import vn.mnqronx.app.R;
import vn.mnqronx.app.data.ApiClient;
import vn.mnqronx.app.data.ApiUtils;
import vn.mnqronx.app.data.SessionManager;
import vn.mnqronx.app.data.TokenAuthenticator;
import vn.mnqronx.app.data.model.ApiResponse;
import vn.mnqronx.app.data.model.AuthData;
import vn.mnqronx.app.data.model.Requests;
import vn.mnqronx.app.databinding.ActivityLoginBinding;
import vn.mnqronx.app.ui.MainActivity;
import vn.mnqronx.app.util.ServerDialog;
import vn.mnqronx.app.util.UiUtils;

public class LoginActivity extends AppCompatActivity {
    public static final String EXTRA_SESSION_EXPIRED = "extra_session_expired";
    public static final String EXTRA_EMAIL = "extra_email";
    public static final String EXTRA_MESSAGE = "extra_message";

    private static final String DEMO_EMAIL = "demo@taskalarm.com";
    private static final String DEMO_PASSWORD = "User@1234";

    private ActivityLoginBinding binding;
    private boolean loading;

    public static Intent intent(Context context, @Nullable String email) {
        Intent intent = new Intent(context, LoginActivity.class);
        if (email != null && !email.trim().isEmpty()) {
            intent.putExtra(EXTRA_EMAIL, email.trim());
        }
        return intent;
    }

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        UiUtils.edgeToEdge(this);

        if (SessionManager.get().isLoggedIn()) {
            openMain();
            return;
        }

        binding = ActivityLoginBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());
        UiUtils.applySystemBarsPadding(binding.getRoot(), true, true);

        updateServerLabel();
        binding.tvServer.setOnClickListener(v -> ServerDialog.show(this, this::updateServerLabel));
        binding.btnDemo.setOnClickListener(v -> fillDemo());
        binding.btnLogin.setOnClickListener(v -> attemptLogin());
        binding.btnForgot.setOnClickListener(v -> startActivity(
                new Intent(this, ForgotPasswordActivity.class)));
        binding.tvRegister.setOnClickListener(v -> startActivity(
                new Intent(this, RegisterActivity.class)));
        binding.etPassword.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_DONE) {
                attemptLogin();
                return true;
            }
            return false;
        });

        String prefill = getIntent().getStringExtra(EXTRA_EMAIL);
        if (!TextUtils.isEmpty(prefill)) {
            binding.etEmail.setText(prefill);
            binding.etEmail.setSelection(prefill.length());
            binding.etPassword.requestFocus();
        }

        if (getIntent().getBooleanExtra(EXTRA_SESSION_EXPIRED, false)) {
            binding.getRoot().post(() ->
                    UiUtils.message(binding.getRoot(), getString(R.string.session_expired)));
        } else {
            String message = getIntent().getStringExtra(EXTRA_MESSAGE);
            if (!TextUtils.isEmpty(message)) {
                binding.getRoot().post(() ->
                        UiUtils.message(binding.getRoot(), message));
            }
        }
    }

    private void fillDemo() {
        binding.tilEmail.setError(null);
        binding.tilPassword.setError(null);
        binding.etEmail.setText(DEMO_EMAIL);
        binding.etPassword.setText(DEMO_PASSWORD);
        binding.etPassword.setSelection(DEMO_PASSWORD.length());
        UiUtils.messageShort(binding.getRoot(), getString(R.string.demo_filled));
    }

    private void updateServerLabel() {
        if (binding == null) return;
        binding.tvServer.setText(getString(R.string.server_label, SessionManager.get().getBaseUrl()));
    }

    private void attemptLogin() {
        if (loading) return;
        binding.tilEmail.setError(null);
        binding.tilPassword.setError(null);

        String email = text(binding.etEmail.getText() == null ? null : binding.etEmail.getText().toString());
        String password = text(binding.etPassword.getText() == null ? null : binding.etPassword.getText().toString());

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
        if (password.isEmpty()) {
            binding.tilPassword.setError(getString(R.string.password_required));
            binding.etPassword.requestFocus();
            return;
        }

        UiUtils.hideKeyboard(this);
        setLoading(true);

        ApiClient.get().login(new Requests.Login(email, password))
                .enqueue(new Callback<ApiResponse<AuthData>>() {
                    @Override
                    public void onResponse(Call<ApiResponse<AuthData>> call,
                                           Response<ApiResponse<AuthData>> response) {
                        if (isFinishing() || isDestroyed()) return;
                        setLoading(false);
                        ApiResponse<AuthData> body = response.body();
                        if (response.isSuccessful() && body != null && body.success && body.data != null
                                && !TextUtils.isEmpty(body.data.accessToken)) {
                            SessionManager.get().saveAuth(body.data);
                            TokenAuthenticator.resetSessionFlag();
                            openMain();
                            return;
                        }
                        String message = body != null && !TextUtils.isEmpty(body.message)
                                ? body.message
                                : response.isSuccessful()
                                ? getString(R.string.login_failed)
                                : ApiUtils.errorMessage(response);
                        UiUtils.message(binding.getRoot(), message);
                    }

                    @Override
                    public void onFailure(Call<ApiResponse<AuthData>> call, Throwable t) {
                        if (isFinishing() || isDestroyed()) return;
                        setLoading(false);
                        UiUtils.message(binding.getRoot(), ApiUtils.networkMessage(t));
                    }
                });
    }

    private void setLoading(boolean value) {
        loading = value;
        UiUtils.setLoading(binding.btnLogin, binding.progressLogin, value,
                getString(R.string.logging_in), getString(R.string.login));
        binding.btnDemo.setEnabled(!value);
        binding.btnForgot.setEnabled(!value);
        binding.tvRegister.setEnabled(!value);
        binding.etEmail.setEnabled(!value);
        binding.etPassword.setEnabled(!value);
        binding.tvServer.setEnabled(!value);
    }

    private void openMain() {
        Intent intent = new Intent(this, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        startActivity(intent);
        finish();
    }

    private static String text(String value) {
        return value == null ? "" : value.trim();
    }
}
