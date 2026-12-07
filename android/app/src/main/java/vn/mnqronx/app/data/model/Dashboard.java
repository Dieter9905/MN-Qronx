package vn.mnqronx.app.data.model;

import java.util.ArrayList;
import java.util.List;

public class Dashboard {
    public int todayCount;
    public int overdueCount;
    public int completedCount;
    public int upcomingCount;
    public List<Task> todayTasks = new ArrayList<>();
    public List<Task> overdueTasks = new ArrayList<>();
}
