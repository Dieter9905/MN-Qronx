package vn.mnqronx.app.data.model;

/**
 * Category xuất hiện ở 3 dạng payload khác nhau:
 * - GET /categories: id / name / color
 * - Task list (Prisma thô): categoryId / categoryName / colorCode
 * - Task detail (đã transform): id / name / color
 * Các getter dưới đây gom chúng về một hình dạng thống nhất.
 */
public class Category {
    public int id;
    public int categoryId;
    public String name;
    public String categoryName;
    public String color;
    public String colorCode;
    public boolean isActive = true;
    public int taskCount;

    public int stableId() {
        return id > 0 ? id : categoryId;
    }

    public String displayName() {
        if (name != null && !name.isEmpty()) return name;
        if (categoryName != null && !categoryName.isEmpty()) return categoryName;
        return "Danh mục";
    }

    public String displayColor() {
        if (color != null && !color.isEmpty()) return color;
        if (colorCode != null && !colorCode.isEmpty()) return colorCode;
        return "#2563EB";
    }
}
