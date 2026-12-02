package vn.mnqronx.app.data.model;

public class User {
    public int userId;
    public String fullName;
    public String email;
    public String phoneNumber;
    public String avatarUrl;
    public String role;
    public String plan;
    public String planStartedAt;
    public String planExpiresAt;
    public int points;
    public int loginStreak;
    public String lastLoginDate;
    public String inviteCode;
    public boolean isActive;
    public String createdAt;

    public String safeName() {
        if (fullName != null && !fullName.trim().isEmpty()) return fullName.trim();
        if (email != null && email.contains("@")) return email.substring(0, email.indexOf('@'));
        return "Bạn";
    }

    public String planLabel() {
        String p = plan == null ? "FREE" : plan.toUpperCase();
        switch (p) {
            case "PLUS":
                return "Plus";
            case "PRO":
                return "Pro";
            case "BUSINESS":
                return "Business";
            default:
                return "Miễn phí";
        }
    }
}
