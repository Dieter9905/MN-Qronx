package vn.mnqronx.app.ui.tasks;

import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.LinearLayoutManager;

import com.google.android.material.dialog.MaterialAlertDialogBuilder;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

import retrofit2.Call;
import retrofit2.Callback;
import retrofit2.Response;
import vn.mnqronx.app.R;
import vn.mnqronx.app.data.ApiClient;
import vn.mnqronx.app.data.ApiUtils;
import vn.mnqronx.app.data.model.ApiResponse;
import vn.mnqronx.app.data.model.Category;
import vn.mnqronx.app.data.model.Task;
import vn.mnqronx.app.data.model.TaskListData;
import vn.mnqronx.app.databinding.FragmentTasksBinding;
import vn.mnqronx.app.ui.Refreshable;
import vn.mnqronx.app.util.DateUtils;
import vn.mnqronx.app.util.UiUtils;

public class TasksFragment extends Fragment implements Refreshable {
    private static final int FILTER_ALL = 0;
    private static final int FILTER_TODAY = 1;
    private static final int FILTER_UPCOMING = 2;
    private static final int FILTER_OVERDUE = 3;
    private static final int FILTER_COMPLETED = 4;

    private FragmentTasksBinding binding;
    private TaskAdapter adapter;
    private final List<Task> allTasks = new ArrayList<>();
    private int filter = FILTER_ALL;
    private boolean loading;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container,
                             @Nullable Bundle savedInstanceState) {
        binding = FragmentTasksBinding.inflate(inflater, container, false);
        return binding.getRoot();
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        binding.swipeTasks.setColorSchemeResources(R.color.brand_blue);
        adapter = new TaskAdapter(new TaskAdapter.Listener() {
            @Override
            public void onOpen(Task task) {
                startActivity(TaskDetailActivity.intent(requireContext(), task.stableId()));
            }

            @Override
            public void onToggle(Task task) {
                toggleTask(task);
            }

            @Override
            public void onEdit(Task task) {
                startActivity(TaskEditActivity.intent(requireContext(), task.stableId()));
            }

            @Override
            public void onDelete(Task task) {
                confirmDelete(task);
            }
        });
        binding.rvTasks.setLayoutManager(new LinearLayoutManager(requireContext()));
        binding.rvTasks.setAdapter(adapter);
        binding.swipeTasks.setOnRefreshListener(this::loadData);

        binding.chipGroupFilter.setOnCheckedChangeListener((group, checkedId) -> {
            if (checkedId == R.id.chipToday) {
                filter = FILTER_TODAY;
            } else if (checkedId == R.id.chipUpcoming) {
                filter = FILTER_UPCOMING;
            } else if (checkedId == R.id.chipOverdue) {
                filter = FILTER_OVERDUE;
            } else if (checkedId == R.id.chipCompleted) {
                filter = FILTER_COMPLETED;
            } else {
                filter = FILTER_ALL;
            }
            applyFilter();
        });

        binding.etSearch.addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {
            }

            @Override
            public void onTextChanged(CharSequence s, int start, int before, int count) {
            }

            @Override
            public void afterTextChanged(Editable s) {
                applyFilter();
            }
        });
    }

    @Override
    public void onResume() {
        super.onResume();
        if (binding != null) loadData();
    }

    @Override
    public void refreshData() {
        loadData();
    }

    private void loadData() {
        if (loading || binding == null) return;
        loading = true;
        binding.swipeTasks.setRefreshing(true);
        binding.progressTasks.setVisibility(allTasks.isEmpty() ? View.VISIBLE : View.GONE);

        ApiClient.get().getTasks(1, 200, "dueAsc", null, null)
                .enqueue(new Callback<ApiResponse<TaskListData>>() {
                    @Override
                    public void onResponse(Call<ApiResponse<TaskListData>> call,
                                           Response<ApiResponse<TaskListData>> response) {
                        loading = false;
                        if (binding == null || !isAdded()) return;
                        binding.swipeTasks.setRefreshing(false);
                        binding.progressTasks.setVisibility(View.GONE);

                        if (!response.isSuccessful() || response.body() == null
                                || !response.body().success || response.body().data == null) {
                            binding.progressTasks.setVisibility(View.GONE);
                            UiUtils.message(binding.getRoot(), errorOf(response));
                            return;
                        }

                        allTasks.clear();
                        if (response.body().data.items != null) {
                            allTasks.addAll(response.body().data.items);
                        }
                        applyFilter();
                    }

                    @Override
                    public void onFailure(Call<ApiResponse<TaskListData>> call, Throwable t) {
                        loading = false;
                        if (binding == null || !isAdded()) return;
                        binding.swipeTasks.setRefreshing(false);
                        binding.progressTasks.setVisibility(View.GONE);
                        UiUtils.message(binding.getRoot(), ApiUtils.networkMessage(t));
                    }
                });
    }

    private void applyFilter() {
        if (binding == null || adapter == null) return;
        String query = binding.etSearch.getText() == null
                ? "" : binding.etSearch.getText().toString().trim().toLowerCase(new Locale("vi", "VN"));

        List<Task> matched = new ArrayList<>();
        for (Task task : allTasks) {
            if (!matchesMode(task)) continue;
            if (!query.isEmpty() && !matchesQuery(task, query)) continue;
            matched.add(task);
        }

        List<Task> ordered = new ArrayList<>();
        if (filter == FILTER_ALL) {
            for (Task task : matched) if (task.isOpen()) ordered.add(task);
            for (Task task : matched) if (!task.isOpen()) ordered.add(task);
        } else {
            ordered.addAll(matched);
        }

        adapter.submit(ordered);
        binding.tvTaskCount.setText(getString(R.string.task_count, ordered.size()));
        binding.tvTaskCount.setVisibility(View.VISIBLE);

        boolean empty = ordered.isEmpty();
        binding.emptyState.setVisibility(empty ? View.VISIBLE : View.GONE);
        if (empty) {
            binding.tvEmptyTitle.setText(emptyTitle(query));
            binding.tvEmptySubtitle.setText(emptySubtitle(query));
        }
    }

    private boolean matchesMode(Task task) {
        if (filter == FILTER_COMPLETED) return task.isCompleted();
        if (task.isCompleted() || task.isCancelled()) return false;

        if (filter == FILTER_TODAY) return DateUtils.isToday(task.dueAt);
        if (filter == FILTER_UPCOMING) return DateUtils.isAfterToday(task.dueAt);
        if (filter == FILTER_OVERDUE) return DateUtils.isPast(task.dueAt);
        return true;
    }

    private boolean matchesQuery(Task task, String query) {
        if (contains(task.title, query) || contains(task.description, query)) return true;
        Category category = task.categoryInfo();
        return category != null && contains(category.displayName(), query);
    }

    private static boolean contains(String value, String query) {
        return value != null && value.toLowerCase(new Locale("vi", "VN")).contains(query);
    }

    private int emptyTitle(String query) {
        if (!query.isEmpty()) return R.string.empty_search_title;
        switch (filter) {
            case FILTER_TODAY:
                return R.string.empty_today_title;
            case FILTER_UPCOMING:
                return R.string.empty_upcoming_title;
            case FILTER_OVERDUE:
                return R.string.empty_overdue_title;
            case FILTER_COMPLETED:
                return R.string.empty_completed_title;
            default:
                return R.string.empty_all_title;
        }
    }

    private int emptySubtitle(String query) {
        if (!query.isEmpty()) return R.string.empty_search_sub;
        switch (filter) {
            case FILTER_TODAY:
                return R.string.empty_today_sub;
            case FILTER_UPCOMING:
                return R.string.empty_upcoming_sub;
            case FILTER_OVERDUE:
                return R.string.empty_overdue_sub;
            case FILTER_COMPLETED:
                return R.string.empty_completed_sub;
            default:
                return R.string.empty_all_sub;
        }
    }

    private void toggleTask(Task task) {
        if (task.isCancelled() || binding == null) return;
        Call<ApiResponse<Object>> call = task.isCompleted()
                ? ApiClient.get().reopenTask(task.stableId())
                : ApiClient.get().completeTask(task.stableId());

        call.enqueue(new Callback<ApiResponse<Object>>() {
            @Override
            public void onResponse(Call<ApiResponse<Object>> call,
                                   Response<ApiResponse<Object>> response) {
                if (binding == null || !isAdded()) return;
                if (response.isSuccessful() && response.body() != null && response.body().success) {
                    UiUtils.messageShort(binding.getRoot(),
                            getString(task.isCompleted()
                                    ? R.string.task_reopened_msg
                                    : R.string.task_completed_msg));
                    loadData();
                } else {
                    UiUtils.message(binding.getRoot(), errorOf(response));
                }
            }

            @Override
            public void onFailure(Call<ApiResponse<Object>> call, Throwable t) {
                if (binding == null || !isAdded()) return;
                UiUtils.message(binding.getRoot(), ApiUtils.networkMessage(t));
            }
        });
    }

    private void confirmDelete(Task task) {
        if (binding == null) return;
        new MaterialAlertDialogBuilder(requireContext())
                .setTitle(R.string.delete_task_title)
                .setMessage(R.string.delete_task_message)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.delete, (dialog, which) -> deleteTask(task))
                .show();
    }

    private void deleteTask(Task task) {
        ApiClient.get().deleteTask(task.stableId()).enqueue(new Callback<ApiResponse<Object>>() {
            @Override
            public void onResponse(Call<ApiResponse<Object>> call,
                                   Response<ApiResponse<Object>> response) {
                if (binding == null || !isAdded()) return;
                if (response.isSuccessful() && response.body() != null && response.body().success) {
                    UiUtils.messageShort(binding.getRoot(), getString(R.string.task_deleted_msg));
                    loadData();
                } else {
                    UiUtils.message(binding.getRoot(), errorOf(response));
                }
            }

            @Override
            public void onFailure(Call<ApiResponse<Object>> call, Throwable t) {
                if (binding == null || !isAdded()) return;
                UiUtils.message(binding.getRoot(), ApiUtils.networkMessage(t));
            }
        });
    }

    private String errorOf(Response<?> response) {
        if (response.body() instanceof ApiResponse) {
            ApiResponse<?> body = (ApiResponse<?>) response.body();
            if (body.message != null && !body.message.trim().isEmpty()) return body.message;
        }
        return response.isSuccessful() ? getString(R.string.load_error) : ApiUtils.errorMessage(response);
    }

    @Override
    public void onDestroyView() {
        binding = null;
        adapter = null;
        super.onDestroyView();
    }
}
