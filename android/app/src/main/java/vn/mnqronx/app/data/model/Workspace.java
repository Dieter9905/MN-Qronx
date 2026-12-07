package vn.mnqronx.app.data.model;

import com.google.gson.annotations.SerializedName;

public class Workspace {
    public int workspaceId;
    public String type;
    public String name;
    public int ownerId;
    public String inviteCode;
    @SerializedName("_count")
    public WorkspaceCount count;

    public String typeLabel() {
        if ("STUDENT".equals(type)) return "Lớp học";
        if ("TEAM".equals(type)) return "Nhóm";
        return "Cá nhân";
    }
}
