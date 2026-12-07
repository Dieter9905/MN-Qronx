package vn.mnqronx.app.data;

import com.google.gson.JsonObject;

import java.util.List;
import java.util.Map;

import retrofit2.Call;
import retrofit2.http.Body;
import retrofit2.http.DELETE;
import retrofit2.http.GET;
import retrofit2.http.PATCH;
import retrofit2.http.POST;
import retrofit2.http.PUT;
import retrofit2.http.Path;
import retrofit2.http.Query;
import vn.mnqronx.app.data.model.ApiResponse;
import vn.mnqronx.app.data.model.AuthData;
import vn.mnqronx.app.data.model.Category;
import vn.mnqronx.app.data.model.Dashboard;
import vn.mnqronx.app.data.model.RefreshData;
import vn.mnqronx.app.data.model.Requests;
import vn.mnqronx.app.data.model.Stats;
import vn.mnqronx.app.data.model.Task;
import vn.mnqronx.app.data.model.TaskListData;
import vn.mnqronx.app.data.model.User;
import vn.mnqronx.app.data.model.WorkspaceMembership;

public interface ApiService {
    @POST("auth/login")
    Call<ApiResponse<AuthData>> login(@Body Requests.Login body);

    @POST("auth/register")
    Call<ApiResponse<User>> register(@Body Requests.Register body);

    @POST("auth/send-verification-code")
    Call<ApiResponse<JsonObject>> sendVerificationCode(@Body Requests.Email body);

    @POST("auth/forgot-password")
    Call<ApiResponse<JsonObject>> forgotPassword(@Body Requests.Email body);

    @POST("auth/reset-password")
    Call<ApiResponse<Object>> resetPassword(@Body Requests.ResetPassword body);

    @POST("auth/refresh-token")
    Call<ApiResponse<RefreshData>> refreshToken(@Body Requests.RefreshToken body);

    @POST("auth/logout")
    Call<ApiResponse<Object>> logout();

    @GET("me")
    Call<ApiResponse<User>> getMe();

    @PUT("me/password")
    Call<ApiResponse<Object>> changePassword(@Body Requests.ChangePassword body);

    @GET("me/stats")
    Call<ApiResponse<Stats>> getStats();

    @GET("tasks")
    Call<ApiResponse<TaskListData>> getTasks(
            @Query("page") int page,
            @Query("pageSize") int pageSize,
            @Query("sort") String sort,
            @Query("status") String status,
            @Query("keyword") String keyword
    );

    @GET("tasks/{taskId}")
    Call<ApiResponse<Task>> getTask(@Path("taskId") int taskId);

    @POST("tasks")
    Call<ApiResponse<Task>> createTask(@Body Requests.UpsertTask body);

    @PUT("tasks/{taskId}")
    Call<ApiResponse<Task>> updateTask(@Path("taskId") int taskId, @Body Requests.UpsertTask body);

    /**
     * Bản cập nhật dùng JsonObject để có thể gửi categoryId = null khi người dùng
     * bỏ chọn danh mục. Gson mặc định bỏ qua trường null nên UpsertTask không làm
     * được việc này.
     */
    @PUT("tasks/{taskId}")
    Call<ApiResponse<Task>> updateTaskJson(@Path("taskId") int taskId, @Body JsonObject body);

    @DELETE("tasks/{taskId}")
    Call<ApiResponse<Object>> deleteTask(@Path("taskId") int taskId);

    @POST("tasks/{taskId}/complete")
    Call<ApiResponse<Object>> completeTask(@Path("taskId") int taskId);

    @POST("tasks/{taskId}/reopen")
    Call<ApiResponse<Object>> reopenTask(@Path("taskId") int taskId);

    @GET("categories")
    Call<ApiResponse<List<Category>>> getCategories();

    @POST("categories")
    Call<ApiResponse<Category>> createCategory(@Body Requests.UpsertCategory body);

    @PUT("categories/{categoryId}")
    Call<ApiResponse<Category>> updateCategory(@Path("categoryId") int categoryId,
                                               @Body Requests.UpsertCategory body);

    @PATCH("categories/{categoryId}/active")
    Call<ApiResponse<Category>> toggleCategory(@Path("categoryId") int categoryId,
                                               @Body Map<String, Boolean> body);

    @GET("dashboard")
    Call<ApiResponse<Dashboard>> getDashboard();

    @GET("workspaces")
    Call<ApiResponse<List<WorkspaceMembership>>> getWorkspaces();
}
