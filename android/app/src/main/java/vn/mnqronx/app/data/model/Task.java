package vn.mnqronx.app.data.model;

import java.util.ArrayList;
import java.util.List;

public class Task {
    public int taskId;
    public int id;
    public int userId;
    public Integer categoryId;
    public Integer parentTaskId;
    public Integer workspaceId;
    public String title;
    public String description;
    public String priority;
    public String status;
    public String dueAt;
    public String repeatType;
    public List<Integer> repeatDays;
    public String completedAt;
    public String createdAt;
    public Category category;
    public List<Subtask> subtasks;
    public List<Reminder> reminders;

    public int stableId() {
        return id > 0 ? id : taskId;
    }

    public boolean isCompleted() {
        return "COMPLETED".equals(status);
    }

    public boolean isCancelled() {
        return "CANCELLED".equals(status);
    }

    public boolean isOpen() {
        return !isCompleted() && !isCancelled();
    }

    public String safeTitle() {
        return title == null || title.trim().isEmpty() ? "(Không tiêu đề)" : title;
    }

    public Category categoryInfo() {
        return category;
    }

    public List<Subtask> safeSubtasks() {
        return subtasks == null ? new ArrayList<>() : subtasks;
    }

    public List<Reminder> safeReminders() {
        return reminders == null ? new ArrayList<>() : reminders;
    }
}
