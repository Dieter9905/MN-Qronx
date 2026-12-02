package vn.mnqronx.app.util;

import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Calendar;
import java.util.Locale;

public final class DateUtils {
    private static final ZoneId ZONE = ZoneId.systemDefault();
    private static final Locale VI = new Locale("vi", "VN");
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm", VI);
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("dd/MM", VI);
    private static final DateTimeFormatter DAY_YEAR = DateTimeFormatter.ofPattern("dd/MM/yyyy", VI);
    private static final DateTimeFormatter FULL = DateTimeFormatter.ofPattern("HH:mm • dd/MM/yyyy", VI);

    private DateUtils() {
    }

    public static Instant parse(String iso) {
        if (iso == null || iso.trim().isEmpty()) return null;
        String value = iso.trim();
        try {
            return OffsetDateTime.parse(value).toInstant();
        } catch (Exception ignored) {
        }
        try {
            return Instant.parse(value);
        } catch (Exception ignored) {
        }
        try {
            return LocalDateTime.parse(value).atZone(ZONE).toInstant();
        } catch (Exception ignored) {
        }
        return null;
    }

    public static Calendar toCalendar(String iso) {
        Calendar calendar = Calendar.getInstance();
        Instant instant = parse(iso);
        if (instant != null) calendar.setTimeInMillis(instant.toEpochMilli());
        return calendar;
    }

    public static String iso(Calendar calendar) {
        return Instant.ofEpochMilli(calendar.getTimeInMillis()).toString();
    }

    public static String isoFromNow(long plusMillis) {
        return Instant.ofEpochMilli(System.currentTimeMillis() + plusMillis).toString();
    }

    public static String dueLabel(String iso) {
        Instant instant = parse(iso);
        if (instant == null) return "Chưa đặt hạn";
        ZonedDateTime value = instant.atZone(ZONE);
        LocalDate date = value.toLocalDate();
        LocalDate today = LocalDate.now(ZONE);
        String time = TIME.format(value);
        if (date.equals(today)) return "Hôm nay • " + time;
        if (date.equals(today.plusDays(1))) return "Mai • " + time;
        if (date.equals(today.minusDays(1))) return "Hôm qua • " + time;
        if (date.getYear() == today.getYear()) return DAY.format(value) + " • " + time;
        return DAY_YEAR.format(value) + " • " + time;
    }

    public static String fullDateTime(String iso) {
        Instant instant = parse(iso);
        if (instant == null) return "—";
        return FULL.format(instant.atZone(ZONE));
    }

    public static String dateOnly(String iso) {
        Instant instant = parse(iso);
        return instant == null ? "—" : DAY_YEAR.format(instant.atZone(ZONE));
    }

    public static String todayLong() {
        ZonedDateTime now = ZonedDateTime.now(ZONE);
        return weekday(now.getDayOfWeek()) + ", " + DAY_YEAR.format(now);
    }

    public static String dueDay(Calendar calendar) {
        ZonedDateTime value = calendar.toInstant().atZone(ZONE);
        return weekday(value.getDayOfWeek()) + ", " + DAY_YEAR.format(value);
    }

    public static String dueTime(Calendar calendar) {
        return TIME.format(calendar.toInstant().atZone(ZONE));
    }

    public static boolean isToday(String iso) {
        Instant instant = parse(iso);
        return instant != null && instant.atZone(ZONE).toLocalDate().equals(LocalDate.now(ZONE));
    }

    public static boolean isPast(String iso) {
        Instant instant = parse(iso);
        return instant != null && instant.isBefore(Instant.now());
    }

    public static boolean isFuture(String iso) {
        Instant instant = parse(iso);
        return instant != null && instant.isAfter(Instant.now());
    }

    public static boolean isAfterToday(String iso) {
        Instant instant = parse(iso);
        if (instant == null) return false;
        return instant.atZone(ZONE).toLocalDate().isAfter(LocalDate.now(ZONE));
    }

    public static String weekday(DayOfWeek day) {
        switch (day) {
            case MONDAY:
                return "Thứ Hai";
            case TUESDAY:
                return "Thứ Ba";
            case WEDNESDAY:
                return "Thứ Tư";
            case THURSDAY:
                return "Thứ Năm";
            case FRIDAY:
                return "Thứ Sáu";
            case SATURDAY:
                return "Thứ Bảy";
            default:
                return "Chủ nhật";
        }
    }
}
