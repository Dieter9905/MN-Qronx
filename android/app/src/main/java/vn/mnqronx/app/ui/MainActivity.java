package vn.mnqronx.app.ui;

import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.fragment.app.Fragment;

import vn.mnqronx.app.R;
import vn.mnqronx.app.data.SessionManager;
import vn.mnqronx.app.databinding.ActivityMainBinding;
import vn.mnqronx.app.ui.auth.LoginActivity;
import vn.mnqronx.app.ui.categories.CategoriesFragment;
import vn.mnqronx.app.ui.home.HomeFragment;
import vn.mnqronx.app.ui.profile.ProfileFragment;
import vn.mnqronx.app.ui.tasks.TaskEditActivity;
import vn.mnqronx.app.ui.tasks.TasksFragment;
import vn.mnqronx.app.util.UiUtils;

public class MainActivity extends AppCompatActivity {
    private static final String STATE_TAB = "state_tab";

    private ActivityMainBinding binding;
    private int currentTab = R.id.nav_home;
    private long lastBackPress;

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        UiUtils.edgeToEdge(this);

        if (!SessionManager.get().isLoggedIn()) {
            startActivity(LoginActivity.intent(this, null));
            finish();
            return;
        }

        binding = ActivityMainBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());

        applyInsets();
        setupNavigation(savedInstanceState);
        setupBackNavigation();
    }

    private void applyInsets() {
        UiUtils.applySystemBarsPadding(binding.getRoot(), true, false);

        int baseBottom = binding.bottomNav.getPaddingBottom();
        ViewCompat.setOnApplyWindowInsetsListener(binding.bottomNav, (view, windowInsets) -> {
            Insets bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars());
            view.setPadding(view.getPaddingLeft(), view.getPaddingTop(),
                    view.getPaddingRight(), baseBottom + bars.bottom);
            return windowInsets;
        });
        ViewCompat.requestApplyInsets(binding.bottomNav);
    }

    private void setupNavigation(@Nullable Bundle savedInstanceState) {
        if (savedInstanceState != null) {
            currentTab = savedInstanceState.getInt(STATE_TAB, R.id.nav_home);
            binding.bottomNav.getMenu().findItem(currentTab).setChecked(true);
            updateFab();
        }

        binding.bottomNav.setOnItemSelectedListener(item -> {
            showTab(item.getItemId());
            return true;
        });

        binding.fabAdd.setOnClickListener(v ->
                startActivity(TaskEditActivity.intent(this, 0)));

        if (savedInstanceState == null) {
            showTab(R.id.nav_home);
            binding.bottomNav.getMenu().findItem(R.id.nav_home).setChecked(true);
        }
    }

    private void setupBackNavigation() {
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (currentTab != R.id.nav_home) {
                    selectTab(R.id.nav_home);
                    return;
                }
                long now = SystemClock.elapsedRealtime();
                if (now - lastBackPress < 2000) {
                    finish();
                } else {
                    lastBackPress = now;
                    Toast.makeText(MainActivity.this, R.string.exiting, Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    private void showTab(int itemId) {
        Fragment fragment;
        if (itemId == R.id.nav_tasks) {
            fragment = new TasksFragment();
        } else if (itemId == R.id.nav_categories) {
            fragment = new CategoriesFragment();
        } else if (itemId == R.id.nav_profile) {
            fragment = new ProfileFragment();
        } else {
            itemId = R.id.nav_home;
            fragment = new HomeFragment();
        }

        currentTab = itemId;
        getSupportFragmentManager()
                .beginTransaction()
                .replace(R.id.fragmentContainer, fragment)
                .commit();
        updateFab();
    }

    private void updateFab() {
        boolean show = currentTab == R.id.nav_home || currentTab == R.id.nav_tasks;
        binding.fabAdd.setVisibility(show ? View.VISIBLE : View.GONE);
    }

    /** HomeFragment gọi khi bấm "Xem tất cả" / "Xem công việc". */
    public void selectTab(int itemId) {
        if (binding == null) return;
        if (binding.bottomNav.getSelectedItemId() == itemId) {
            showTab(itemId);
        } else {
            binding.bottomNav.setSelectedItemId(itemId);
        }
    }

    public void refreshCurrent() {
        Fragment fragment = getSupportFragmentManager().findFragmentById(R.id.fragmentContainer);
        if (fragment instanceof Refreshable) {
            ((Refreshable) fragment).refreshData();
        }
    }

    @Override
    protected void onSaveInstanceState(@androidx.annotation.NonNull Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putInt(STATE_TAB, currentTab);
    }

    /** Được dùng khi TokenAuthenticator phát hiện phiên đã hết hạn. */
    public static Intent expiredSessionIntent(android.content.Context context) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        return intent;
    }
}
