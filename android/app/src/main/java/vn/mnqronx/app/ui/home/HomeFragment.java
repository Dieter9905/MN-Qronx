package vn.mnqronx.app.ui.home;

import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.LinearLayoutManager;

import com.google.android.material.dialog.MaterialAlertDialogBuilder;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

import retrofit2.Call;
import retrofit2.Callback;
import retrofit2.Response;
import vn.mnqronx.app.R;
import vn.mnqronx.app.data.ApiClient;
import vn.mnqronx.app.data.ApiUtils;
import vn.mnqronx.app.data.SessionManager;
import vn.mnqronx.app.data.model.ApiResponse;
import vn.mnqronx.app.data.model.Task;
import vn.mnqronx.app.data.model.TaskListData;
import vn.mnqronx.app.data.model.User;
import vn.mnqronx.app.databinding.FragmentHomeBinding;
import vn.mnqronx.app.ui.MainActivity;
import vn.mnqronx.app.ui.Refreshable;
import vn.mnqronx.app.ui.tasks.TaskAdapter;
import vn.mnqronx.app.ui.tasks.TaskDetailActivity;
import vn.mnqronx.app.ui.tasks.TaskEditActivity;
import vn.mnqronx.app.util.AvatarLoader;
import vn.mnqronx.app.util.DateUtils;
import vn.mnqronx.app.util.UiUtils;

public class HomeFragment extends Fragment implements Refreshable {
    private static final int HOME_LIMIT = 5;

    private FragmentHomeBinding binding;
    private TaskAdapter overdueAdapter;
    private TaskAdapter todayAdapter;
    private boolean loading;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container,
                             @Nullable Bundle savedInstanceState) {
        binding = FragmentHomeBinding.inflate(inflater, container, false);
        return binding.getRoot();
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        binding.tvDate.setText(DateUtils.todayLong());
        binding.swipeHome.setColorSchemeResources(R.color.brand_blue);

        TaskAdapter.Listener listener = new TaskAdapter.Listener() {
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
        };

        overdueAdapter = new TaskAdapter(listener);
        todayAdapter = new TaskAdapter(listener);
        binding.rvOverdue.setLayoutManager(new LinearLayoutManager(requireContext()));
        binding.rvToday.setLayoutManager(new LinearLayoutManager(requireContext()));
        binding.rvOverdue.setAdapter(overdueAdapter);
        binding.rvToday.setAdapter(todayAdapter);

        binding.swipeHome.setOnRefreshListener(this::loadData);
        binding.btnViewAll.setOnClickListener(v -> openTasks());
        binding.tvSeeOverdue.setOnClickListener(v -> openTasks());
        binding.tvSeeToday.setOnClickListener(v -> openTasks());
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

    private void openTasks() {
        if (getActivity() instanceof MainActivity) {
            ((MainActivity) getActivity()).selectTab(R.id.nav_tasks);
        }
    }

    private void loadData() {
        if (loading || binding == null) return;
        loading = true;
        binding.swipeHome.setRefreshing(true);

        ApiClient.get().getTasks(1, 200, "dueAsc", null, null)
                .enqueue(new Callback<ApiResponse<TaskListData>>() {
                    @Override
                    public void onResponse(Call<ApiResponse<TaskListData>> call,
                                           Response<ApiResponse<TaskListData>> response) {
                        loading = false;
                        if (binding == null || !isAdded()) return;
                        binding.swipeHome.setRefreshing(false);

                        if (!response.isSuccessful() || response.body() == null
                                || !response.body().success || response.body().data == null) {
                            UiUtils.message(binding.getRoot(), errorOf(response));
                            return;
                        }

                        List<Task> tasks = response.body().data.items;
                        if (tasks == null) tasks = new ArrayList<>();
                        bindData(tasks);
                    }

                    @Override
                    public void onFailure(Call<ApiResponse<TaskListData>> call, Throwable t) {
                        loading = false;
                        if (binding == null || !isAdded()) return;
                        binding.swipeHome.setRefreshing(false);
                        UiUtils.message(binding.getRoot(), ApiUtils.networkMessage(t));
                    }
                });
    }

    private void bindData(List<Task> tasks) {
        bindUser();

        Instant now = Instant.now();
        List<Task> overdue = new ArrayList<>();
        List<Task> today = new ArrayList<>();
        int upcoming = 0;
        int completed = 0;

        for (Task task : tasks) {
            if (task.isCompleted()) {
                completed++;
                continue;
            }
            if (task.isCancelled()) continue;

            Instant due = DateUtils.parse(task.dueAt);
            if (due != null && due.isBefore(now)) {
                overdue.add(task);
            } else if (DateUtils.isToday(task.dueAt)) {
                today.add(task);
            } else if (DateUtils.isAfterToday(task.dueAt)) {
                upcoming++;
            }
        }

        binding.tvTodayCount.setText(String.valueOf(today.size()));
        binding.tvOverdueCount.setText(String.valueOf(overdue.size()));
        binding.tvUpcomingCount.setText(String.valueOf(upcoming));
        binding.tvCompletedCount.setText(String.valueOf(completed));
        binding.tvBannerCount.setText(getString(R.string.tasks_to_handle, overdue.size() + today.size()));

        binding.tvOverdueHeader.setText(getString(R.string.overdue_section, overdue.size()));
        binding.tvTodayHeader.setText(getString(R.string.today_section, today.size()));

        overdueAdapter.submit(limit(overdue));
        todayAdapter.submit(limit(today));

        binding.tvOverdueEmpty.setVisibility(overdue.isEmpty() ? View.VISIBLE : View.GONE);
        binding.tvTodayEmpty.setVisibility(today.isEmpty() ? View.VISIBLE : View.GONE);

        User user = SessionManager.get().getUser();
        binding.tvStreak.setText(user == null ? "🔥 0" : "🔥 " + user.loginStreak);
    }

    private void bindUser() {
        User user = SessionManager.get().getUser();
        if (user == null) {
            binding.tvGreeting.setText(R.string.greeting_plain);
            return;
        }
        binding.tvGreeting.setText(getString(R.string.greeting, UiUtils.firstName(user.safeName())));
        binding.tvStreak.setText("🔥 " + user.loginStreak);
        AvatarLoader.load(binding.ivAvatar, binding.tvAvatarInitial, user.avatarUrl, user.fullName);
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

    private static List<Task> limit(List<Task> source) {
        if (source.size() <= HOME_LIMIT) return source;
        return new ArrayList<>(source.subList(0, HOME_LIMIT));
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
        overdueAdapter = null;
        todayAdapter = null;
        super.onDestroyView();
    }
}
