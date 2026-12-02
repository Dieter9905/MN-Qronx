package vn.mnqronx.app.ui.categories;

import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.text.TextUtils;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.LinearLayoutManager;

import com.google.android.material.dialog.MaterialAlertDialogBuilder;

import java.util.Collections;
import java.util.List;

import retrofit2.Call;
import retrofit2.Callback;
import retrofit2.Response;
import vn.mnqronx.app.R;
import vn.mnqronx.app.data.ApiClient;
import vn.mnqronx.app.data.ApiUtils;
import vn.mnqronx.app.data.model.ApiResponse;
import vn.mnqronx.app.data.model.Category;
import vn.mnqronx.app.data.model.Requests;
import vn.mnqronx.app.databinding.DialogCategoryBinding;
import vn.mnqronx.app.databinding.FragmentCategoriesBinding;
import vn.mnqronx.app.ui.Refreshable;
import vn.mnqronx.app.util.UiUtils;

public class CategoriesFragment extends Fragment implements Refreshable {
    private static final String[] PALETTE = {
            "#2563EB", "#EF4444", "#F59E0B", "#10B981", "#14B8A6",
            "#8B5CF6", "#EC4899", "#F97316", "#64748B", "#84CC16"
    };

    private FragmentCategoriesBinding binding;
    private CategoryAdapter adapter;
    private boolean loading;
    private boolean dialogSaving;
    private String activeColor = PALETTE[0];

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container,
                             @Nullable Bundle savedInstanceState) {
        binding = FragmentCategoriesBinding.inflate(inflater, container, false);
        return binding.getRoot();
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        binding.swipeCategories.setColorSchemeResources(R.color.brand_blue);
        adapter = new CategoryAdapter(new CategoryAdapter.Listener() {
            @Override
            public void onEdit(Category category) {
                showCategoryDialog(category);
            }

            @Override
            public void onToggle(Category category, boolean active) {
                toggleCategory(category, active);
            }
        });
        binding.rvCategories.setLayoutManager(new LinearLayoutManager(requireContext()));
        binding.rvCategories.setAdapter(adapter);
        binding.swipeCategories.setOnRefreshListener(this::loadCategories);
        binding.btnAddCategory.setOnClickListener(v -> showCategoryDialog(null));
    }

    @Override
    public void onResume() {
        super.onResume();
        if (binding != null) loadCategories();
    }

    @Override
    public void refreshData() {
        loadCategories();
    }

    private void loadCategories() {
        if (loading || binding == null) return;
        loading = true;
        binding.swipeCategories.setRefreshing(true);
        if (adapter == null || adapter.getItemCount() == 0) {
            binding.progressCategories.setVisibility(View.VISIBLE);
        }

        ApiClient.get().getCategories().enqueue(new Callback<ApiResponse<List<Category>>>() {
            @Override
            public void onResponse(Call<ApiResponse<List<Category>>> call,
                                   Response<ApiResponse<List<Category>>> response) {
                loading = false;
                if (binding == null || !isAdded()) return;
                binding.swipeCategories.setRefreshing(false);
                binding.progressCategories.setVisibility(View.GONE);

                if (!response.isSuccessful() || response.body() == null
                        || !response.body().success || response.body().data == null) {
                    UiUtils.message(binding.getRoot(), errorOf(response));
                    return;
                }

                List<Category> categories = response.body().data;
                adapter.submit(categories);
                binding.emptyCategories.setVisibility(
                        categories.isEmpty() ? View.VISIBLE : View.GONE);
            }

            @Override
            public void onFailure(Call<ApiResponse<List<Category>>> call, Throwable t) {
                loading = false;
                if (binding == null || !isAdded()) return;
                binding.swipeCategories.setRefreshing(false);
                binding.progressCategories.setVisibility(View.GONE);
                UiUtils.message(binding.getRoot(), ApiUtils.networkMessage(t));
            }
        });
    }

    private void toggleCategory(Category category, boolean active) {
        if (binding == null) return;
        ApiClient.get().toggleCategory(category.stableId(),
                        Collections.singletonMap("isActive", active))
                .enqueue(new Callback<ApiResponse<Category>>() {
                    @Override
                    public void onResponse(Call<ApiResponse<Category>> call,
                                           Response<ApiResponse<Category>> response) {
                        if (binding == null || !isAdded()) return;
                        if (response.isSuccessful() && response.body() != null
                                && response.body().success) {
                            category.isActive = active;
                            if (response.body().data != null) {
                                // Phản hồi toggle không kèm _count nên taskCount = 0;
                                // giữ nguyên số việc đang hiển thị trên danh sách.
                                category.isActive = response.body().data.isActive;
                            }
                            adapter.notifyDataSetChanged();
                            UiUtils.messageShort(binding.getRoot(), getString(
                                    active ? R.string.category_visible : R.string.category_hidden_msg));
                        } else {
                            UiUtils.message(binding.getRoot(), errorOf(response));
                            loadCategories();
                        }
                    }

                    @Override
                    public void onFailure(Call<ApiResponse<Category>> call, Throwable t) {
                        if (binding == null || !isAdded()) return;
                        UiUtils.message(binding.getRoot(), ApiUtils.networkMessage(t));
                        loadCategories();
                    }
                });
    }

    private void showCategoryDialog(@Nullable Category category) {
        if (binding == null) return;
        DialogCategoryBinding dialogBinding = DialogCategoryBinding.inflate(getLayoutInflater());
        boolean editing = category != null;

        String initialName = editing ? category.displayName() : "";
        String initialColor = editing
                ? UiUtils.normalizeHex(category.displayColor(), PALETTE[0])
                : PALETTE[0];

        dialogBinding.etName.setText(initialName);
        if (!initialName.isEmpty()) {
            dialogBinding.etName.setSelection(initialName.length());
        }

        activeColor = initialColor;
        renderColors(dialogBinding, initialColor);

        AlertDialog dialog = new MaterialAlertDialogBuilder(requireContext())
                .setTitle(editing ? R.string.edit_category : R.string.new_category)
                .setView(dialogBinding.getRoot())
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.save, null)
                .create();

        dialog.setOnShowListener(ignored -> {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
                if (dialogSaving) return;
                dialogBinding.tilName.setError(null);
                String name = text(dialogBinding.etName.getText() == null
                        ? null : dialogBinding.etName.getText().toString());
                if (name.isEmpty()) {
                    dialogBinding.tilName.setError(getString(R.string.category_name_required));
                    dialogBinding.etName.requestFocus();
                    return;
                }

                dialogSaving = true;
                dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(false);
                Requests.UpsertCategory body = new Requests.UpsertCategory(name, activeColor);
                Call<ApiResponse<Category>> call = editing
                        ? ApiClient.get().updateCategory(category.stableId(), body)
                        : ApiClient.get().createCategory(body);

                call.enqueue(new Callback<ApiResponse<Category>>() {
                    @Override
                    public void onResponse(Call<ApiResponse<Category>> call,
                                           Response<ApiResponse<Category>> response) {
                        dialogSaving = false;
                        if (dialog.isShowing()) {
                            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(true);
                        }
                        if (!isAdded() || binding == null) return;
                        if (response.isSuccessful() && response.body() != null
                                && response.body().success) {
                            String message = !TextUtils.isEmpty(response.body().message)
                                    ? response.body().message
                                    : getString(editing
                                    ? R.string.category_update_success
                                    : R.string.category_create_success);
                            dialog.dismiss();
                            UiUtils.messageShort(binding.getRoot(), message);
                            loadCategories();
                        } else {
                            UiUtils.message(dialogBinding.getRoot(), errorOf(response));
                        }
                    }

                    @Override
                    public void onFailure(Call<ApiResponse<Category>> call, Throwable t) {
                        dialogSaving = false;
                        if (dialog.isShowing()) {
                            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(true);
                        }
                        if (!isAdded() || binding == null) return;
                        UiUtils.message(dialogBinding.getRoot(), ApiUtils.networkMessage(t));
                    }
                });
            });

            dialogBinding.etName.requestFocus();
        });

        dialog.show();
    }

    private void renderColors(DialogCategoryBinding dialogBinding, String selected) {
        activeColor = selected;
        dialogBinding.colorRow.removeAllViews();
        for (String hex : PALETTE) {
            int color = UiUtils.color(hex, Color.GRAY);
            GradientDrawable drawable = UiUtils.circle(color);
            boolean isSelected = hex.equalsIgnoreCase(selected);
            if (isSelected) {
                drawable.setStroke(UiUtils.dp(requireContext(), 3),
                        Color.parseColor("#0F172A"));
            }

            View dot = new View(requireContext());
            dot.setTag(hex);
            dot.setBackground(drawable);
            dot.setContentDescription(getString(R.string.color_option, hex));
            dot.setAlpha(isSelected ? 1f : 0.72f);
            dot.setOnClickListener(v -> renderColors(dialogBinding, hex));

            int size = UiUtils.dp(requireContext(), isSelected ? 34 : 30);
            android.widget.LinearLayout.LayoutParams params =
                    new android.widget.LinearLayout.LayoutParams(size, size);
            params.setMargins(UiUtils.dp(requireContext(), 4),
                    UiUtils.dp(requireContext(), 2),
                    UiUtils.dp(requireContext(), 4),
                    UiUtils.dp(requireContext(), 2));
            dialogBinding.colorRow.addView(dot, params);
        }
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
        adapter = null;
        super.onDestroyView();
    }
}
