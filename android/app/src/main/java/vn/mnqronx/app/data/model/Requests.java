package vn.mnqronx.app.data.model;

import java.util.List;

public final class Requests {
    private Requests() {
    }

    public static class Login {
        public String email;
        public String password;

        public Login(String email, String password) {
            this.email = email;
            this.password = password;
        }
    }

    public static class Register {
        public String fullName;
        public String email;
        public String password;
        public String verificationCode;
        public String inviteCode;

        public Register(String fullName, String email, String password,
                        String verificationCode, String inviteCode) {
            this.fullName = fullName;
            this.email = email;
            this.password = password;
            this.verificationCode = verificationCode;
            this.inviteCode = inviteCode;
        }
    }

    public static class RefreshToken {
        public String refreshToken;

        public RefreshToken(String refreshToken) {
            this.refreshToken = refreshToken;
        }
    }

    public static class Email {
        public String email;

        public Email(String email) {
            this.email = email;
        }
    }

    public static class ResetPassword {
        public String resetToken;
        public String newPassword;

        public ResetPassword(String resetToken, String newPassword) {
            this.resetToken = resetToken;
            this.newPassword = newPassword;
        }
    }

    public static class ChangePassword {
        public String currentPassword;
        public String newPassword;

        public ChangePassword(String currentPassword, String newPassword) {
            this.currentPassword = currentPassword;
            this.newPassword = newPassword;
        }
    }

    public static class UpsertCategory {
        public String categoryName;
        public String colorCode;

        public UpsertCategory(String categoryName, String colorCode) {
            this.categoryName = categoryName;
            this.colorCode = colorCode;
        }
    }

    public static class UpsertTask {
        public String title;
        public String description;
        public String dueAt;
        public String priority;
        public Integer categoryId;
        public String repeatType;
        public List<ReminderTime> reminders;

        public UpsertTask(String title, String description, String dueAt,
                          String priority, Integer categoryId, String repeatType,
                          List<ReminderTime> reminders) {
            this.title = title;
            this.description = description;
            this.dueAt = dueAt;
            this.priority = priority;
            this.categoryId = categoryId;
            this.repeatType = repeatType;
            this.reminders = reminders;
        }
    }

    public static class ReminderTime {
        public String remindAt;

        public ReminderTime(String remindAt) {
            this.remindAt = remindAt;
        }
    }
}
