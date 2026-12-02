package vn.mnqronx.app.ui.tasks;

import android.app.DatePickerDialog;
import android.app.TimePickerDialog;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.text.TextUtils;
import android.view.View;
import android.widget.ArrayAdapter;

import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;

import com.google.android.material.textfield.MaterialAutoCompleteTextView;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Calendar;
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
import vn.mnqronx.app.data.model.Requests;
import vn.mnqronx.app.data.model.Task;
import vn.mnqronx.app.databinding.ActivityTaskEditBinding;
import vn.mnqronx.app.util.DateUtils;
import vn.mnqronx.app.util.UiUtils;

public class TaskEditActivity extends AppCompatActivity {
    public static final String EXTRA_TASK_ID = "extra_task_id";

    private ActivityTaskEditBinding binding;
    private int taskId;
    private Task editingTask;
    private final Calendar dueCalendar = Calendar.getInstance();
    private String originalDueIso;
    private boolean saving;
    private boolean categoriesLoaded;
    private boolean taskLoaded;

    private String[] priorityValues;
    private String[] priorityLabels;
    private String[] repeatValues;
    private String[] repeatLabels;
    private String[] reminderValues;
    private String[] reminderLabels;

    private final List<String> categoryLabels = new ArrayList<>();
    private final List<Integer> categoryIds = new ArrayList<>();
    private Integer selectedCategoryId;

    public static Intent intent(Context context, int taskId) {
        Intent intent = new Intent(context, TaskEditActivity.class);
        intent.putExtra(EXTRA_TASK_ID, taskId);
        return intent;
    }

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        UiUtils.edgeToEdge(this);
        binding = ActivityTaskEditBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());
        UiUtils.applySystemBarsPadding(binding.getRoot(), true, true);

        taskId = getIntent().getIntExtra(EXTRA_TASK_ID, 0);
        binding.toolbar.setTitle(taskId > 0
                ? getString(R.string.edit_task_title)
                : getString(R.string.new_task_title));
        binding.toolbar.setNavigationOnClickListener(v -> finish());

        setupLabels();
        setupDropdowns();
        setupDuePicker();

        binding.btnSave.setOnClickListener(v -> saveTask());

        Calendar initial = Calendar.getInstance();
        initial.add(Calendar.HOUR_OF_DAY, 1);
        initial.set(Calendar.SECOND, 0);
        initial.set(Calendar.MILLISECOND, 0);
        dueCalendar.setTimeInMillis(initial.getTimeInMillis());
        updateDuePreview();

        loadCategories();
        if (taskId > 0) {
            loadTask();
        } else {
            taskLoaded = true;
        }
    }

    private void setupLabels() {
        priorityValues = new String[]{"LOW", "MEDIUM", "HIGH", "URGENT"};
        priorityLabels = new String[]{
                getString(R.string.priority_low),
                getString(R.string.priority_medium),
                getString(R.string.priority_high),
                getString(R.string.priority_urgent)
        };
        repeatValues = new String[]{"NONE", "DAILY", "WEEKLY", "MONTHLY"};
        repeatLabels = new String[]{
                getString(R.string.repeat_none),
                getString(R.string.repeat_daily),
                getString(R.string.repeat_weekly),
                getString(R.string.repeat_monthly)
        };
        reminderValues = new String[]{"0", "5", "15", "30", "60"};
        reminderLabels = new String[]{
                getString(R.string.reminder_none),
                getString(R.string.reminder_5),
                getString(R.string.reminder_15),
                getString(R.string.reminder_30),
                getString(R.string.reminder_60)
        };
    }

    private void setupDropdowns() {
        setDropdown(binding.etPriority, priorityLabels, getString(R.string.priority_medium));
        setDropdown(binding.etRepeat, repeatLabels, getString(R.string.repeat_none));
        setDropdown(binding.etReminder, reminderLabels, getString(R.string.reminder_none));
        setupCategoryDropdown();

        binding.etCategory.setEnabled(false);
        binding.tilCategory.setEnabled(false);
    }

    private void setupCategoryDropdown() {
        categoryLabels.clear();
        categoryIds.clear();
        categoryLabels.add(getString(R.string.no_category));
        categoryIds.add(null);
        for (Category category : categories()) {
            String label = category.displayName()
                    + (category.isActive ? "" : " • " + getString(R.string.category_hidden));
            categoryLabels.add(label);
            categoryIds.add(category.stableId());
        }

        ArrayAdapter<String> adapter = new ArrayAdapter<>(this,
                android.R.layout.simple_list_item_1, categoryLabels);
        binding.etCategory.setAdapter(adapter);
        binding.etCategory.setOnItemClickListener((parent, view, position, id) ->
                selectedCategoryId = categoryIds.get(position));

        if (selectedCategoryId != null) {
            selectCategoryById(selectedCategoryId);
        } else {
            String text = binding.etCategory.getText() == null
                    ? "" : binding.etCategory.getText().toString();
            if (text.isEmpty() || !categoryLabels.contains(text)) {
                binding.etCategory.setText(getString(R.string.no_category), false);
            }
        }
    }

    private final List<Category> categoryCache = new ArrayList<>();

    private List<Category> categories() {
        return categoryCache;
    }

    private void selectCategoryById(int id) {
        for (int i = 0; i < categoryIds.size(); i++) {
            Integer value = categoryIds.get(i);
            if (value != null && value == id) {
                binding.etCategory.setText(categoryLabels.get(i), false);
                selectedCategoryId = id;
                return;
            }
        }
        binding.etCategory.setText(getString(R.string.no_category), false);
        selectedCategoryId = null;
    }

    private void setDropdown(MaterialAutoCompleteTextView view, String[] labels, String selected) {
        ArrayAdapter<String> adapter = new ArrayAdapter<>(this,
                android.R.layout.simple_list_item_1, labels);
        view.setAdapter(adapter);
        view.setText(selected, false);
    }

    private void setupDuePicker() {
        binding.btnDate.setOnClickListener(v -> {
            DatePickerDialog dialog = new DatePickerDialog(this,
                    (view, year, month, dayOfMonth) -> {
                        dueCalendar.set(Calendar.YEAR, year);
                        dueCalendar.set(Calendar.MONTH, month);
                        dueCalendar.set(Calendar.DAY_OF_MONTH, dayOfMonth);
                        dueCalendar.set(Calendar.SECOND, 0);
                        dueCalendar.set(Calendar.MILLISECOND, 0);
                        updateDuePreview();
                    },
                    dueCalendar.get(Calendar.YEAR),
                    dueCalendar.get(Calendar.MONTH),
                    dueCalendar.get(Calendar.DAY_OF_MONTH));
            dialog.getDatePicker().setMinDate(System.currentTimeMillis() - 1000L);
            dialog.show();
        });

        binding.btnTime.setOnClickListener(v -> {
            TimePickerDialog dialog = new TimePickerDialog(this,
                    (view, hourOfDay, minute) -> {
                        dueCalendar.set(Calendar.HOUR_OF_DAY, hourOfDay);
                        dueCalendar.set(Calendar.MINUTE, minute);
                        dueCalendar.set(Calendar.SECOND, 0);
                        dueCalendar.set(Calendar.MILLISECOND, 0);
                        updateDuePreview();
                    },
                    dueCalendar.get(Calendar.HOUR_OF_DAY),
                    dueCalendar.get(Calendar.MINUTE),
                    true);
            dialog.show();
        });
    }

    private void updateDuePreview() {
        binding.btnDate.setText(DateUtils.dueDay(dueCalendar));
        binding.btnTime.setText(DateUtils.dueTime(dueCalendar));
        binding.tvDuePreview.setText(getString(R.string.due_preview,
                DateUtils.fullDateTime(DateUtils.iso(dueCalendar))));
    }

    private void loadCategories() {
        ApiClient.get().getCategories().enqueue(new Callback<ApiResponse<List<Category>>>() {
            @Override
            public void onResponse(Call<ApiResponse<List<Category>>> call,
                                   Response<ApiResponse<List<Category>>> response) {
                if (isFinishing() || isDestroyed()) return;
                categoriesLoaded = true;
                if (response.isSuccessful() && response.body() != null
                        && response.body().success && response.body().data != null) {
                    categoryCache.clear();
                    categoryCache.addAll(response.body().data);
                } else {
                    UiUtils.message(binding.getRoot(), errorOf(response));
                }
                ensureTaskCategory();
                setupCategoryDropdown();
                binding.etCategory.setEnabled(true);
                binding.tilCategory.setEnabled(true);
            }

            @Override
            public void onFailure(Call<ApiResponse<List<Category>>> call, Throwable t) {
                if (isFinishing() || isDestroyed()) return;
                categoriesLoaded = true;
                ensureTaskCategory();
                setupCategoryDropdown();
                binding.etCategory.setEnabled(true);
                binding.tilCategory.setEnabled(true);
                UiUtils.message(binding.getRoot(), ApiUtils.networkMessage(t));
            }
        });
    }

    private void loadTask() {
        ApiClient.get().getTask(taskId).enqueue(new Callback<ApiResponse<Task>>() {
            @Override
            public void onResponse(Call<ApiResponse<Task>> call,
                                   Response<ApiResponse<Task>> response) {
                if (isFinishing() || isDestroyed()) return;
                if (response.isSuccessful() && response.body() != null
                        && response.body().success && response.body().data != null) {
                    editingTask = response.body().data;
                    taskLoaded = true;
                    ensureTaskCategory();
                    populateForm();
                } else {
                    UiUtils.message(binding.getRoot(), errorOf(response));
                }
            }

            @Override
            public void onFailure(Call<ApiResponse<Task>> call, Throwable t) {
                if (isFinishing() || isDestroyed()) return;
                UiUtils.message(binding.getRoot(), ApiUtils.networkMessage(t));
            }
        });
    }

    private void ensureTaskCategory() {
        if (editingTask == null || editingTask.category == null) return;
        int id = editingTask.category.stableId();
        if (id <= 0) return;
        for (Category category : categoryCache) {
            if (category.stableId() == id) return;
        }
        categoryCache.add(editingTask.category);
    }

    private void populateForm() {
        if (editingTask == null) return;
        binding.etTitle.setText(editingTask.title == null ? "" : editingTask.title);
        binding.etDescription.setText(editingTask.description == null ? "" : editingTask.description);

        originalDueIso = editingTask.dueAt;
        Instant due = DateUtils.parse(editingTask.dueAt);
        if (due != null) {
            dueCalendar.setTimeInMillis(due.toEpochMilli());
            dueCalendar.set(Calendar.SECOND, 0);
            dueCalendar.set(Calendar.MILLISECOND, 0);
        }
        updateDuePreview();

        setSelectedValue(binding.etPriority, priorityValues, priorityLabels,
                editingTask.priority, "MEDIUM");
        setSelectedValue(binding.etRepeat, repeatValues, repeatLabels,
                editingTask.repeatType, "NONE");

        if (editingTask.category != null) {
            selectedCategoryId = editingTask.category.stableId();
        } else {
            selectedCategoryId = editingTask.categoryId;
        }
        if (selectedCategoryId != null && selectedCategoryId == 0) selectedCategoryId = null;
        setupCategoryDropdown();

        setupReminderForEdit();
    }

    private void setSelectedValue(MaterialAutoCompleteTextView view, String[] values,
                                  String[] labels, String value, String fallback) {
        String selected = fallback;
        if (value != null) {
            for (int i = 0; i < values.length; i++) {
                if (values[i].equals(value)) {
                    selected = values[i];
                    break;
                }
            }
        }
        int index = 0;
        for (int i = 0; i < values.length; i++) {
            if (values[i].equals(selected)) {
                index = i;
                break;
            }
        }
        view.setText(labels[index], false);
    }

    private void setupReminderForEdit() {
        binding.tilReminder.setHelperText(getString(R.string.reminder_edit_note));
        binding.tilReminder.setEnabled(false);
        binding.etReminder.setEnabled(false);
        List<Reminder> reminders = editingTask.safeReminders();
        if (reminders.isEmpty()) {
            binding.etReminder.setText(getString(R.string.reminder_none), false);
        } else {
            binding.etReminder.setText(getString(R.string.reminder_has), false);
            binding.tilReminder.setHelperText(getString(R.string.reminder_has)
                    + ": " + DateUtils.fullDateTime(reminders.get(0).remindAt)
                    + "\n" + getString(R.string.reminder_edit_note));
        }
    }

    private void saveTask() {
        if (saving) return;
        binding.tilTitle.setError(null);
        binding.tilDescription.setError(null);

        String title = textOf(binding.etTitle);
        if (title.isEmpty()) {
            binding.tilTitle.setError(getString(R.string.title_required));
            binding.etTitle.requestFocus();
            return;
        }

        if (taskId > 0 && editingTask == null) {
            UiUtils.message(binding.getRoot(), getString(R.string.load_error));
            return;
        }

        boolean dueChanged = isDueChanged();
        if (dueChanged && !dueCalendar.getTime().after(new java.util.Date())) {
            UiUtils.message(binding.getRoot(), getString(R.string.deadline_future));
            return;
        }

        String dueIso = taskId > 0 && !dueChanged && !TextUtils.isEmpty(originalDueIso)
                ? originalDueIso
                : DateUtils.iso(dueCalendar);

        String description = textOf(binding.etDescription);
        String priority = valueOf(binding.etPriority, priorityValues, priorityLabels, "MEDIUM");
        String repeat = valueOf(binding.etRepeat, repeatValues, repeatLabels, "NONE");
        Integer categoryId = selectedCategoryId;

        List<Requests.ReminderTime> reminders = null;
        if (taskId == 0) {
            int minutes = reminderMinutes();
            if (minutes > 0) {
                Instant due = DateUtils.parse(dueIso);
                if (due == null) {
                    UiUtils.message(binding.getRoot(), getString(R.string.deadline_required));
                    return;
                }
                Instant remindAt = due.minusSeconds(minutes * 60L);
                if (!remindAt.isAfter(Instant.now())) {
                    UiUtils.message(binding.getRoot(),
                            "Thời điểm nhắc nhở đã qua. Hãy chọn hạn chót xa hơn.");
                    return;
                }
                reminders = new ArrayList<>();
                reminders.add(new Requests.ReminderTime(remindAt.toString()));
            }
        }

        UiUtils.hideKeyboard(this);
        setSaving(true);

        if (taskId == 0) {
            Requests.UpsertTask body = new Requests.UpsertTask(
                    title,
                    description.isEmpty() ? null : description,
                    dueIso,
                    priority,
                    categoryId,
                    repeat,
                    reminders);
            ApiClient.get().createTask(body).enqueue(createCallback());
        } else {
            JsonObject body = new JsonObject();
            body.addProperty("title", title);
            body.addProperty("description", description);
            body.addProperty("dueAt", dueIso);
            body.addProperty("priority", priority);
            body.addProperty("repeatType", repeat);
            if (categoryId == null) {
                body.add("categoryId", JsonNull.INSTANCE);
            } else {
                body.addProperty("categoryId", categoryId);
            }
            ApiClient.get().updateTaskJson(taskId, body).enqueue(updateCallback());
        }
    }

    private Callback<ApiResponse<Task>> createCallback() {
        return new Callback<ApiResponse<Task>>() {
            @Override
            public void onResponse(Call<ApiResponse<Task>> call,
                                   Response<ApiResponse<Task>> response) {
                finishSave(response, R.string.create_task_success);
            }

            @Override
            public void onFailure(Call<ApiResponse<Task>> call, Throwable t) {
                failSave(t);
            }
        };
    }

    private Callback<ApiResponse<Task>> updateCallback() {
        return new Callback<ApiResponse<Task>>() {
            @Override
            public void onResponse(Call<ApiResponse<Task>> call,
                                   Response<ApiResponse<Task>> response) {
                finishSave(response, R.string.update_task_success);
            }

            @Override
            public void onFailure(Call<ApiResponse<Task>> call, Throwable t) {
                failSave(t);
            }
        };
    }

    private void finishSave(Response<ApiResponse<Task>> response, int successMessage) {
        if (isFinishing() || isDestroyed()) return;
        setSaving(false);
        if (response.isSuccessful() && response.body() != null && response.body().success) {
            UiUtils.messageShort(binding.getRoot(), getString(successMessage));
            setResult(RESULT_OK);
            finish();
        } else {
            UiUtils.message(binding.getRoot(), errorOf(response));
        }
    }

    private void failSave(Throwable t) {
        if (isFinishing() || isDestroyed()) return;
        setSaving(false);
        UiUtils.message(binding.getRoot(), ApiUtils.networkMessage(t));
    }

    private void setSaving(boolean value) {
        saving = value;
        UiUtils.setLoading(binding.btnSave, binding.progressSave, value,
                getString(R.string.saving), getString(R.string.save_task));
        binding.btnDate.setEnabled(!value);
        binding.btnTime.setEnabled(!value);
        binding.etTitle.setEnabled(!value);
        binding.etDescription.setEnabled(!value);
    }

    private int reminderMinutes() {
        String selected = textOf(binding.etReminder);
        for (int i = 0; i < reminderLabels.length; i++) {
            if (reminderLabels[i].equals(selected)) {
                try {
                    return Integer.parseInt(reminderValues[i]);
                } catch (NumberFormatException ignored) {
                    return 0;
                }
            }
        }
        return 0;
    }

    private boolean isDueChanged() {
        if (editingTask == null || TextUtils.isEmpty(originalDueIso)) return true;
        Calendar original = DateUtils.toCalendar(originalDueIso);
        return original.get(Calendar.YEAR) != dueCalendar.get(Calendar.YEAR)
                || original.get(Calendar.MONTH) != dueCalendar.get(Calendar.MONTH)
                || original.get(Calendar.DAY_OF_MONTH) != dueCalendar.get(Calendar.DAY_OF_MONTH)
                || original.get(Calendar.HOUR_OF_DAY) != dueCalendar.get(Calendar.HOUR_OF_DAY)
                || original.get(Calendar.MINUTE) != dueCalendar.get(Calendar.MINUTE);
    }

    private String valueOf(MaterialAutoCompleteTextView view, String[] values,
                           String[] labels, String fallback) {
        String selected = textOf(view);
        for (int i = 0; i < labels.length; i++) {
            if (labels[i].equals(selected)) return values[i];
        }
        return fallback;
    }

    private String textOf(android.widget.TextView view) {
        return view.getText() == null ? "" : view.getText().toString().trim();
    }

    private String errorOf(Response<?> response) {
        if (response.body() instanceof ApiResponse) {
            ApiResponse<?> body = (ApiResponse<?>) response.body();
            if (body.message != null && !body.message.trim().isEmpty()) return body.message;
        }
        return response.isSuccessful() ? getString(R.string.unknown_error) : ApiUtils.errorMessage(response);
    }
}
