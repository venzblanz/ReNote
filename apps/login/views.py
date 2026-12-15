from django.contrib.auth import views as auth_views
from renote.security import check_rate_limit, is_rate_limited


class RateLimitedLoginView(auth_views.LoginView):
    """LoginView with per-IP and per-username rate limiting."""

    def post(self, request, *args, **kwargs):
        limited_ip, _ = is_rate_limited(request, 'login_ip', limit=15, window_seconds=300, include_user=False)
        ident = (request.POST.get('username') or '').strip().lower()[:150]
        limited_id = False
        if ident:
            allowed_id, _ = check_rate_limit('login_id', ident, limit=10, window_seconds=300)
            limited_id = not allowed_id

        if limited_ip or limited_id:
            form = self.get_form()
            form.add_error(None, 'Too many login attempts. Please wait a few minutes and try again.')
            return self.render_to_response(self.get_context_data(form=form), status=429)

        return super().post(request, *args, **kwargs)


class RateLimitedPasswordResetView(auth_views.PasswordResetView):
    """PasswordResetView with per-IP and per-username throttling to prevent quota abuse and spam."""

    def post(self, request, *args, **kwargs):
        limited_ip, _ = is_rate_limited(request, 'pw_reset_ip', limit=5, window_seconds=900, include_user=False)
        user_ident = (request.POST.get('username') or request.POST.get('email') or '').strip().lower()[:150]
        limited_user = False
        if user_ident:
            allowed_user, _ = check_rate_limit('pw_reset_user', user_ident, limit=3, window_seconds=900)
            limited_user = not allowed_user

        if limited_ip or limited_user:
            form = self.get_form()
            form.add_error(None, 'Too many password reset requests. Please wait 15 minutes before trying again.')
            return self.render_to_response(self.get_context_data(form=form), status=429)

        return super().post(request, *args, **kwargs)
