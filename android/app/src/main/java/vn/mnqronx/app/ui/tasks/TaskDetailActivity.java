package vn.mnqronx.app.ui.tasks;

import android.content.Context;
import android.content.Intent;
import android.graphics.Paint;
import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;

import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;

import com.google.android.material.dialog.MaterialAlertDialogBuilder;

import java.util.List;

import retrofit2.Call;
import retrofit2.Callback;
import retrofit2.Response;
import vn.mnqronx.app.R;
import vn.mnqronx.app.data.ApiClient;
import vn.mnqronx.app.data.ApiUtils;
import vn.mnqronx.app.data.model.ApiResponse;
import vn.mnqronx.app.data.model.Category;
import vn.mnqronx.app.data.model.Reminder;
import vn.mnqronx.app.data.model.Subtask;
import vn.mnqronx.app.data.model.Task;
import vn.mnqronx.app.databinding.ActivityTaskDetailBinding;
import vn.mnqronx.app.databinding.ItemSubtaskBinding;
import vn.mnqronx.app.util.DateUtils;
import vn.mnqronx.app.util.UiUtils;

public class TaskDetailActivity extends AppCompatActivity {
    public static final String EXTRA_TASK_ID = "extra_task_id";

    private ActivityTaskDetailBinding binding;
    private int taskId;
    private Task currentTask;
    private boolean loading;

    public static Intent intent(Context context, int taskId) {
        Intent intent = new Intent(context, TaskDetailActivity.class);
        intent.putExtra(EXTRA_TASK_ID, taskId);
        return intent;
    }

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        UiUtils.edgeToEdge(this);
        binding = ActivityTaskDetailBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());
        UiUtils.applySystemBarsPadding(binding.getRoot(), true, true);

        taskId = getIntent().getIntExtra(EXTRA_TASK_ID, 0);
        if (taskId <= 0) {
            finish();
            return;
        }

        binding.toolbar.setNavigationOnClickListener(v -> finish());
        binding.toolbar.inflateMenu(R.menu.menu_task_detail);
        binding.toolbar.setOnMenuItemClickListener(item -> {
            if (item.getItemId() == R.id.action_edit) {
                if (currentTask != null && currentTask.isOpen()) {
                    startActivity(TaskEditActivity.intent(this, currentTask.stableId()));
                }
                return true;
            }
            if (item.getItemId() == R.id.action_delete) {
                confirmDelete();
                return true;
            }
            return false;
        });

        binding.btnComplete.setOnClickListener(v -> {
            if (currentTask == null) return;
            toggleCurrent();
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        loadTask();
    }

    private void loadTask() {
        if (loading) return;
        loading = true;
        binding.progressDetail.setVisibility(View.VISIBLE);

        ApiClient.get().getTask(taskId).enqueue(new Callback<ApiResponse<Task>>() {
            @Override
            public void onResponse(Call<ApiResponse<Task>> call,
                                   Response<ApiResponse<Task>> response) {
                loading = false;
                if (isFinishing() || isDestroyed()) return;
                binding.progressDetail.setVisibility(View.GONE);

                if (response.isSuccessful() && response.body() != null
                        && response.body().success && response.body().data != null) {
                    currentTask = response.body().data;
                    bindTask(currentTask);
                } else {
                    UiUtils.message(binding.getRoot(), errorOf(response));
                }
            }

            @Override
            public void onFailure(Call<ApiResponse<Task>> call, Throwable t) {
                loading = false;
                if (isFinishing() || isDestroyed()) return;
                binding.progressDetail.setVisibility(View.GONE);
                UiUtils.message(binding.getRoot(), ApiUtils.networkMessage(t));
            }
        });
    }

    private void bindTask(Task task) {
        UiUtils.statusPill(this, binding.tvStatus, task.status);
        UiUtils.priorityPill(this, binding.tvPriority, task.priority);
        binding.tvTitle.setText(task.safeTitle());

        Category category = task.categoryInfo();
        if (category != null) {
            binding.tvCategory.setVisibility(View.VISIBLE);
            binding.tvCategory.setText("● " + category.displayName());
            binding.tvCategory.setTextColor(UiUtils.color(
                    category.displayColor(),
                    ContextCompat.getColor(this, R.color.text_secondary)));
        } else {
            binding.tvCategory.setVisibility(View.GONE);
        }

        binding.tvDue.setText(DateUtils.fullDateTime(task.dueAt));
        int dueColor = task.isOpen() && DateUtils.isPast(task.dueAt)
                ? ContextCompat.getColor(this, R.color.danger)
                : ContextCompat.getColor(this, R.color.text_primary);
        binding.tvDue.setTextColor(dueColor);

        binding.tvRepeat.setText(UiUtils.repeatLabel(task.repeatType));
        binding.tvCreated.setText(DateUtils.dateOnly(task.createdAt));

        List<Reminder> reminders = task.safeReminders();
        if (reminders.isEmpty()) {
            binding.tvReminder.setText(R.string.reminder_none);
        } else if (reminders.size() == 1) {
            binding.tvReminder.setText(DateUtils.fullDateTime(reminders.get(0).remindAt));
        } else {
            binding.tvReminder.setText(reminders.size() + " nhắc nhở");
        }

        String description = task.description == null ? "" : task.description.trim();
        if (description.isEmpty()) {
            binding.tvDescription.setText(R.string.no_description);
            binding.tvDescription.setTextColor(ContextCompat.getColor(this, R.color.text_secondary));
        } else {
            binding.tvDescription.setText(description);
            binding.tvDescription.setTextColor(ContextCompat.getColor(this, R.color.text_primary));
        }

        bindSubtasks(task.safeSubtasks());
        bindReminders(reminders);

        if (task.isCompleted()) {
            binding.btnComplete.setText(R.string.reopen);
            binding.btnComplete.setEnabled(true);
        } else if (task.isCancelled()) {
            binding.btnComplete.setText(R.string.status_cancelled);
            binding.btnComplete.setEnabled(false);
        } else {
            binding.btnComplete.setText(R.string.mark_done);
            binding.btnComplete.setEnabled(true);
        }

        if (binding.toolbar.getMenu().findItem(R.id.action_edit) != null) {
            binding.toolbar.getMenu().findItem(R.id.action_edit).setVisible(task.isOpen());
        }
    }

    private void bindSubtasks(List<Subtask> subtasks) {
        binding.layoutSubtasks.removeAllViews();
        boolean empty = subtasks.isEmpty();
        binding.tvNoSubtasks.setVisibility(empty ? View.VISIBLE : View.GONE);
        binding.layoutSubtasks.setVisibility(empty ? View.GONE : View.VISIBLE);
        if (empty) return;

        for (Subtask subtask : subtasks) {
            ItemSubtaskBinding row = ItemSubtaskBinding.inflate(
                    LayoutInflater.from(this), binding.layoutSubtasks, false);
            String content = subtask.content == null ? "" : subtask.content;
            row.tvContent.setText(content);
            if (subtask.isCompleted) {
                row.ivCheck.setImageResource(R.drawable.ic_check_circle);
                row.ivCheck.setColorFilter(ContextCompat.getColor(this, R.color.success));
                row.tvContent.setTextColor(ContextCompat.getColor(this, R.color.text_muted));
                row.tvContent.setPaintFlags(row.tvContent.getPaintFlags()
                        | Paint.STRIKE_THRU_TEXT_FLAG);
            } else {
                row.ivCheck.setImageResource(R.drawable.ic_circle_outline);
                row.ivCheck.setColorFilter(ContextCompat.getColor(this, R.color.text_muted));
                row.tvContent.setTextColor(ContextCompat.getColor(this, R.color.text_primary));
                row.tvContent.setPaintFlags(row.tvContent.getPaintFlags()
                        & ~Paint.STRIKE_THRU_TEXT_FLAG);
            }
            binding.layoutSubtasks.addView(row.getRoot());
        }
    }

    private void bindReminders(List<Reminder> reminders) {
        binding.layoutReminders.removeAllViews();
        boolean empty = reminders.isEmpty();
        binding.tvNoReminders.setVisibility(empty ? View.VISIBLE : View.GONE);
        binding.layoutReminders.setVisibility(empty ? View.GONE : View.VISIBLE);
        if (empty) return;

        for (Reminder reminder : reminders) {
            ItemSubtaskBinding row = ItemSubtaskBinding.inflate(
                    LayoutInflater.from(this), binding.layoutReminders, false);
            row.ivCheck.setImageResource(R.drawable.ic_clock);
            row.ivCheck.setColorFilter(ContextCompat.getColor(this, R.color.warning));
            row.tvContent.setText(DateUtils.fullDateTime(reminder.remindAt)
                    + "  ·  " + reminderStatus(reminder.status));
            row.tvContent.setTextColor(ContextCompat.getColor(this, R.color.text_primary));
            binding.layoutReminders.addView(row.getRoot());
        }
    }

    private String reminderStatus(String status) {
        if ("TRIGGERED".equals(status)) return getString(R.string.reminder_status_triggered);
        if ("CANCELLED".equals(status)) return getString(R.string.reminder_status_cancelled);
        if ("DISMISSED".equals(status)) return getString(R.string.reminder_status_dismissed);
        if ("SNOOZED".equals(status)) return getString(R.string.reminder_status_snoozed);
        return getString(R.string.reminder_status_scheduled);
    }

    private void toggleCurrent() {
        if (currentTask == null) return;
        boolean reopen = currentTask.isCompleted();
        binding.btnComplete.setEnabled(false);
        binding.progressDetail.setVisibility(View.VISIBLE);

        Call<ApiResponse<Object>> call = reopen
                ? ApiClient.get().reopenTask(currentTask.stableId())
                : ApiClient.get().completeTask(currentTask.stableId());

        call.enqueue(new Callback<ApiResponse<Object>>() {
            @Override
            public void onResponse(Call<ApiResponse<Object>> call,
                                   Response<ApiResponse<Object>> response) {
                if (isFinishing() || isDestroyed()) return;
                binding.progressDetail.setVisibility(View.GONE);
                binding.btnComplete.setEnabled(true);
                if (response.isSuccessful() && response.body() != null && response.body().success) {
                    UiUtils.messageShort(binding.getRoot(),
                            getString(reopen ? R.string.task_reopened_msg : R.string.task_completed_msg));
                    loadTask();
                } else {
                    UiUtils.message(binding.getRoot(), errorOf(response));
                }
            }

            @Override
            public void onFailure(Call<ApiResponse<Object>> call, Throwable t) {
                if (isFinishing() || isDestroyed()) return;
                binding.progressDetail.setVisibility(View.GONE);
                binding.btnComplete.setEnabled(true);
                UiUtils.message(binding.getRoot(), ApiUtils.networkMessage(t));
            }
        });
    }

    private void confirmDelete() {
        new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.delete_task_title)
                .setMessage(R.string.delete_task_message)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.delete, (dialog, which) -> deleteTask())
                .show();
    }

    private void deleteTask() {
        ApiClient.get().deleteTask(taskId).enqueue(new Callback<ApiResponse<Object>>() {
            @Override
            public void onResponse(Call<ApiResponse<Object>> call,
                                   Response<ApiResponse<Object>> response) {
                if (isFinishing() || isDestroyed()) return;
                if (response.isSuccessful() && response.body() != null && response.body().success) {
                    UiUtils.messageShort(binding.getRoot(), getString(R.string.task_deleted_msg));
                    finish();
                } else {
                    UiUtils.message(binding.getRoot(), errorOf(response));
                }
            }

            @Override
            public void onFailure(Call<ApiResponse<Object>> call, Throwable t) {
                if (isFinishing() || isDestroyed()) return;
                UiUtils.message(binding.getRoot(), ApiUtils.networkMessage(t));
            }
        });
    }

    private String errorOf(Response<?> response) {
        if (response.body() instanceof ApiResponse) {
            ApiResponse<?> body = (ApiResponse<?>) response.body();
            if (body.message != null && !body.message.trim().isEmpty()) return body.message;
        }
        return response.isSuccessful() ? getString(R.string.unknown_error) : ApiUtils.errorMessage(response);
    }
}
