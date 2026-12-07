package vn.mnqronx.app.ui.profile;

import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.text.TextUtils;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.fragment.app.Fragment;

import com.google.android.material.dialog.MaterialAlertDialogBuilder;

import java.util.ArrayList;
import java.util.List;

import retrofit2.Call;
import retrofit2.Callback;
import retrofit2.Response;
import vn.mnqronx.app.BuildConfig;
import vn.mnqronx.app.R;
import vn.mnqronx.app.data.ApiClient;
import vn.mnqronx.app.data.ApiUtils;
import vn.mnqronx.app.data.SessionManager;
import vn.mnqronx.app.data.TokenAuthenticator;
import vn.mnqronx.app.data.model.ApiResponse;
import vn.mnqronx.app.data.model.Requests;
import vn.mnqronx.app.data.model.Stats;
import vn.mnqronx.app.data.model.User;
import vn.mnqronx.app.data.model.Workspace;
import vn.mnqronx.app.data.model.WorkspaceMembership;
import vn.mnqronx.app.databinding.DialogChangePasswordBinding;
import vn.mnqronx.app.databinding.FragmentProfileBinding;
import vn.mnqronx.app.ui.Refreshable;
import vn.mnqronx.app.ui.auth.LoginActivity;
import vn.mnqronx.app.util.AvatarLoader;
import vn.mnqronx.app.util.ServerDialog;
import vn.mnqronx.app.util.UiUtils;

public class ProfileFragment extends Fragment implements Refreshable {
    private FragmentProfileBinding binding;
    private final List<WorkspaceMembership> memberships = new ArrayList<>();
    private boolean loading;
    private int pendingPart;
    private boolean loggingOut;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container,
                             @Nullable Bundle savedInstanceState) {
        binding = FragmentProfileBinding.inflate(inflater, container, false);
        return binding.getRoot();
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        binding.swipeProfile.setColorSchemeResources(R.color.brand_blue);
        binding.swipeProfile.setOnRefreshListener(this::loadProfile);
        binding.tvVersion.setText(getString(R.string.version_label, BuildConfig.VERSION_NAME));
        binding.tvServerValue.setText(SessionManager.get().getBaseUrl());

        binding.rowWorkspace.setOnClickListener(v -> showWorkspaceDialog());
        binding.rowInvite.setOnClickListener(v -> copyInviteCode());
        binding.rowPassword.setOnClickListener(v -> showChangePasswordDialog());
        binding.rowServer.setOnClickListener(v ->
                ServerDialog.show(requireActivity(), this::bindServer));
        binding.rowAbout.setOnClickListener(v -> showAboutDialog());
        binding.btnLogout.setOnClickListener(v -> confirmLogout());
    }

    @Override
    public void onResume() {
        super.onResume();
        if (binding != null) loadProfile();
    }

    @Override
    public void refreshData() {
        loadProfile();
    }

    private void loadProfile() {
        if (loading || binding == null) return;
        loading = true;
        binding.swipeProfile.setRefreshing(true);

        bindCachedUser();
        bindWorkspace();

        ApiClient.get().getWorkspaces().enqueue(new Callback<ApiResponse<List<WorkspaceMembership>>>() {
            @Override
            public void onResponse(Call<ApiResponse<List<WorkspaceMembership>>> call,
                                   Response<ApiResponse<List<WorkspaceMembership>>> response) {
                if (binding == null || !isAdded()) return;
                if (response.isSuccessful() && response.body() != null
                        && response.body().success && response.body().data != null) {
                    applyWorkspaces(response.body().data);
                } else if (!response.isSuccessful()) {
                    UiUtils.message(binding.getRoot(), errorOf(response));
                }
                loadMeAndStats();
            }

            @Override
            public void onFailure(Call<ApiResponse<List<WorkspaceMembership>>> call, Throwable t) {
                if (binding == null || !isAdded()) return;
                UiUtils.message(binding.getRoot(), ApiUtils.networkMessage(t));
                loadMeAndStats();
            }
        });
    }

    private void applyWorkspaces(List<WorkspaceMembership> data) {
        memberships.clear();
        if (data != null) memberships.addAll(data);

        SessionManager session = SessionManager.get();
        int currentId = session.getWorkspaceId();
        WorkspaceMembership chosen = null;
        for (WorkspaceMembership membership : memberships) {
            if (membership.workspaceId == currentId) {
                chosen = membership;
                break;
            }
        }
        if (chosen == null) {
            for (WorkspaceMembership membership : memberships) {
                if (membership.isDefault) {
                    chosen = membership;
                    break;
                }
            }
        }
        if (chosen == null && !memberships.isEmpty()) chosen = memberships.get(0);
        if (chosen != null && chosen.workspace != null) {
            session.setWorkspace(chosen.workspace);
        }
        bindWorkspace();
    }

    private void loadMeAndStats() {
        pendingPart = 2;
        ApiClient.get().getMe().enqueue(new Callback<ApiResponse<User>>() {
            @Override
            public void onResponse(Call<ApiResponse<User>> call,
                                   Response<ApiResponse<User>> response) {
                if (binding == null || !isAdded()) return;
                if (response.isSuccessful() && response.body() != null
                        && response.body().success && response.body().data != null) {
                    SessionManager.get().saveUser(response.body().data);
                    bindUser(response.body().data);
                } else if (!response.isSuccessful()) {
                    UiUtils.message(binding.getRoot(), errorOf(response));
                }
                completePart();
            }

            @Override
            public void onFailure(Call<ApiResponse<User>> call, Throwable t) {
                if (binding == null || !isAdded()) return;
                UiUtils.message(binding.getRoot(), ApiUtils.networkMessage(t));
                completePart();
            }
        });

        ApiClient.get().getStats().enqueue(new Callback<ApiResponse<Stats>>() {
            @Override
            public void onResponse(Call<ApiResponse<Stats>> call,
                                   Response<ApiResponse<Stats>> response) {
                if (binding == null || !isAdded()) return;
                if (response.isSuccessful() && response.body() != null
                        && response.body().success && response.body().data != null) {
                    bindStats(response.body().data);
                } else if (!response.isSuccessful()) {
                    UiUtils.message(binding.getRoot(), errorOf(response));
                }
                completePart();
            }

            @Override
            public void onFailure(Call<ApiResponse<Stats>> call, Throwable t) {
                if (binding == null || !isAdded()) return;
                UiUtils.message(binding.getRoot(), ApiUtils.networkMessage(t));
                completePart();
            }
        });
    }

    private void completePart() {
        pendingPart--;
        if (pendingPart > 0) return;
        loading = false;
        if (binding != null) binding.swipeProfile.setRefreshing(false);
    }

    private void bindCachedUser() {
        bindUser(SessionManager.get().getUser());
    }

    private void bindUser(@Nullable User user) {
        if (binding == null || user == null) return;
        binding.tvProfileName.setText(user.safeName());
        binding.tvProfileEmail.setText(user.email == null ? "—" : user.email);
        binding.tvPlan.setText(user.planLabel());
        binding.tvPoints.setText(String.valueOf(user.points));
        binding.tvStreak.setText(String.valueOf(user.loginStreak));
        binding.tvInviteCode.setText(TextUtils.isEmpty(user.inviteCode)
                ? getString(R.string.invite_missing)
                : user.inviteCode);
        AvatarLoader.load(binding.ivProfileAvatar, binding.tvAvatarInitial,
                user.avatarUrl, user.fullName);
    }

    private void bindStats(@Nullable Stats stats) {
        if (binding == null || stats == null) return;
        binding.tvCompletedStats.setText(String.valueOf(stats.completedCount));
    }

    private void bindWorkspace() {
        if (binding == null) return;
        WorkspaceMembership current = currentMembership();
        if (current == null || current.workspace == null) {
            binding.tvWorkspaceName.setText(R.string.workspace_none);
            binding.tvWorkspaceType.setText(R.string.workspace_personal);
            return;
        }
        Workspace workspace = current.workspace;
        binding.tvWorkspaceName.setText(TextUtils.isEmpty(workspace.name)
                ? getString(R.string.workspace_none)
                : workspace.name);
        binding.tvWorkspaceType.setText(workspaceTypeLabel(workspace.type));
    }

    @Nullable
    private WorkspaceMembership currentMembership() {
        int currentId = SessionManager.get().getWorkspaceId();
        for (WorkspaceMembership membership : memberships) {
            if (membership.workspaceId == currentId) return membership;
        }
        if (!memberships.isEmpty()) return memberships.get(0);
        return null;
    }

    private String workspaceTypeLabel(@Nullable String type) {
        if ("STUDENT".equals(type)) return getString(R.string.workspace_student);
        if ("TEAM".equals(type)) return getString(R.string.workspace_team);
        return getString(R.string.workspace_personal);
    }

    private void showWorkspaceDialog() {
        if (binding == null) return;
        if (memberships.isEmpty()) {
            UiUtils.messageShort(binding.getRoot(), getString(R.string.no_workspace_available));
            return;
        }

        final String[] labels = new String[memberships.size()];
        int currentId = SessionManager.get().getWorkspaceId();
        int checked = -1;
        for (int i = 0; i < memberships.size(); i++) {
            WorkspaceMembership membership = memberships.get(i);
            Workspace workspace = membership.workspace;
            String name = workspace == null || TextUtils.isEmpty(workspace.name)
                    ? getString(R.string.workspace_none)
                    : workspace.name;
            String type = workspaceTypeLabel(workspace == null ? null : workspace.type);
            labels[i] = workspace != null && "PERSONAL".equals(workspace.type)
                    ? name
                    : name + " · " + type;
            if (membership.workspaceId == currentId) {
                checked = i;
                labels[i] = "✓ " + labels[i];
            }
        }
        if (checked < 0 && !memberships.isEmpty()) {
            labels[0] = "✓ " + labels[0];
        }

        new MaterialAlertDialogBuilder(requireContext())
                .setTitle(R.string.choose_workspace)
                .setItems(labels, (dialog, which) -> selectWorkspace(memberships.get(which)))
                .setNegativeButton(R.string.cancel, null)
                .show();
    }

    private void selectWorkspace(WorkspaceMembership membership) {
        if (binding == null || membership.workspace == null) return;
        SessionManager session = SessionManager.get();
        if (session.getWorkspaceId() == membership.workspaceId) return;
        session.setWorkspace(membership.workspace);
        bindWorkspace();
        UiUtils.messageShort(binding.getRoot(), getString(R.string.workspace_changed));
        if (getActivity() instanceof vn.mnqronx.app.ui.MainActivity) {
            ((vn.mnqronx.app.ui.MainActivity) getActivity()).refreshCurrent();
        } else {
            loadProfile();
        }
    }

    private void copyInviteCode() {
        User user = SessionManager.get().getUser();
        if (binding == null || user == null || TextUtils.isEmpty(user.inviteCode)) {
            if (binding != null) {
                UiUtils.messageShort(binding.getRoot(), getString(R.string.invite_missing));
            }
            return;
        }
        UiUtils.copy(requireContext(), getString(R.string.invite_code_label), user.inviteCode);
        UiUtils.messageShort(binding.getRoot(), getString(R.string.copy_invite));
    }

    private void showChangePasswordDialog() {
        if (binding == null) return;
        DialogChangePasswordBinding dialogBinding =
                DialogChangePasswordBinding.inflate(getLayoutInflater());
        AlertDialog dialog = new MaterialAlertDialogBuilder(requireContext())
                .setTitle(R.string.change_password)
                .setView(dialogBinding.getRoot())
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.save, null)
                .create();

        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE)
                .setOnClickListener(v -> {
                    dialogBinding.tilCurrent.setError(null);
                    dialogBinding.tilNew.setError(null);
                    dialogBinding.tilConfirm.setError(null);

                    String current = text(dialogBinding.etCurrentPassword.getText() == null
                            ? null : dialogBinding.etCurrentPassword.getText().toString());
                    String newPassword = text(dialogBinding.etNewPassword.getText() == null
                            ? null : dialogBinding.etNewPassword.getText().toString());
                    String confirm = text(dialogBinding.etConfirmPassword.getText() == null
                            ? null : dialogBinding.etConfirmPassword.getText().toString());

                    if (current.isEmpty()) {
                        dialogBinding.tilCurrent.setError(getString(R.string.password_required));
                        dialogBinding.etCurrentPassword.requestFocus();
                        return;
                    }
                    if (newPassword.length() < 6) {
                        dialogBinding.tilNew.setError(getString(R.string.password_short));
                        dialogBinding.etNewPassword.requestFocus();
                        return;
                    }
                    if (newPassword.equals(current)) {
                        dialogBinding.tilNew.setError(getString(R.string.password_same));
                        dialogBinding.etNewPassword.requestFocus();
                        return;
                    }
                    if (!newPassword.equals(confirm)) {
                        dialogBinding.tilConfirm.setError(getString(R.string.password_mismatch));
                        dialogBinding.etConfirmPassword.requestFocus();
                        return;
                    }

                    dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(false);
                    dialog.getButton(AlertDialog.BUTTON_POSITIVE).setText(R.string.loading);
                    ApiClient.get().changePassword(
                                    new Requests.ChangePassword(current, newPassword))
                            .enqueue(new Callback<ApiResponse<Object>>() {
                                @Override
                                public void onResponse(Call<ApiResponse<Object>> call,
                                                       Response<ApiResponse<Object>> response) {
                                    if (!isAdded()) return;
                                    dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(true);
                                    dialog.getButton(AlertDialog.BUTTON_POSITIVE)
                                            .setText(R.string.save);
                                    if (response.isSuccessful() && response.body() != null
                                            && response.body().success) {
                                        dialog.dismiss();
                                        User user = SessionManager.get().getUser();
                                        String email = user == null ? null : user.email;
                                        logoutToLogin(email, getString(R.string.password_changed));
                                    } else {
                                        UiUtils.message(dialogBinding.getRoot(), errorOf(response));
                                    }
                                }

                                @Override
                                public void onFailure(Call<ApiResponse<Object>> call, Throwable t) {
                                    if (!isAdded()) return;
                                    dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(true);
                                    dialog.getButton(AlertDialog.BUTTON_POSITIVE)
                                            .setText(R.string.save);
                                    UiUtils.message(dialogBinding.getRoot(),
                                            ApiUtils.networkMessage(t));
                                }
                            });
                }));

        dialog.show();
    }

    private void showAboutDialog() {
        new MaterialAlertDialogBuilder(requireContext())
                .setTitle(R.string.about)
                .setMessage(R.string.about_content)
                .setPositiveButton(R.string.close, null)
                .show();
    }

    private void confirmLogout() {
        if (binding == null || loggingOut) return;
        new MaterialAlertDialogBuilder(requireContext())
                .setTitle(R.string.logout)
                .setMessage(R.string.logout_confirm)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.logout, (dialog, which) -> performLogout())
                .show();
    }

    private void performLogout() {
        if (loggingOut) return;
        loggingOut = true;
        if (binding != null) {
            binding.btnLogout.setEnabled(false);
            binding.btnLogout.setText(R.string.logging_out);
        }
        ApiClient.get().logout().enqueue(new Callback<ApiResponse<Object>>() {
            @Override
            public void onResponse(Call<ApiResponse<Object>> call,
                                   Response<ApiResponse<Object>> response) {
                logoutToLogin(null, null);
            }

            @Override
            public void onFailure(Call<ApiResponse<Object>> call, Throwable t) {
                logoutToLogin(null, null);
            }
        });
    }

    private void logoutToLogin(@Nullable String email, @Nullable String message) {
        Context context = getContext();
        SessionManager.get().clearAuth();
        TokenAuthenticator.resetSessionFlag();
        if (context == null) return;
        Intent intent = LoginActivity.intent(context, email);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        if (!TextUtils.isEmpty(message)) {
            intent.putExtra(LoginActivity.EXTRA_MESSAGE, message);
        }
        context.startActivity(intent);
        if (getActivity() != null) getActivity().finish();
    }

    private void bindServer() {
        if (binding == null) return;
        binding.tvServerValue.setText(SessionManager.get().getBaseUrl());
    }

    private String errorOf(Response<?> response) {
        if (response.body() instanceof ApiResponse) {
            ApiResponse<?> body = (ApiResponse<?>) response.body();
            if (!TextUtils.isEmpty(body.message)) return body.message;
        }
        return response.isSuccessful()
                ? getString(R.string.unknown_error)
                : ApiUtils.errorMessage(response);
    }

    private static String text(String value) {
        return value == null ? "" : value.trim();
    }

    @Override
    public void onDestroyView() {
        binding = null;
        super.onDestroyView();
    }
}
