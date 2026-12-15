import logging
from django import forms
from django.contrib.auth import get_user_model
from django.contrib.auth.forms import SetPasswordForm
from django.contrib.auth.tokens import default_token_generator
from django.contrib.sites.shortcuts import get_current_site
from django.core.mail import EmailMultiAlternatives
from django.template import loader
from django.utils.encoding import force_bytes
from django.utils.http import urlsafe_base64_encode

logger = logging.getLogger(__name__)
UserModel = get_user_model()


def _mask_email(email):
    """Mask email local-part before writing operational logs."""
    raw = str(email or '').strip()
    if '@' not in raw:
        return '***'
    local, domain = raw.split('@', 1)
    prefix = local[:1] if local else ''
    return f'{prefix}***@{domain}'


class CustomPasswordResetForm(forms.Form):
    """
    Username-based password reset form: looks up the account by username and sends
    the recovery link to the email address linked to that account without revealing
    account existence or email addresses on screen.
    """
    username = forms.CharField(
        label="Username",
        max_length=150,
        widget=forms.TextInput(
            attrs={
                "id": "id_username",
                "name": "username",
                "placeholder": "Enter your username",
                "autocomplete": "username",
                "required": True,
                "autofocus": True,
            }
        ),
    )

    def get_users(self, username):
        clean_username = (username or '').strip()
        if not clean_username:
            return []
        active_users = UserModel._default_manager.filter(
            username__iexact=clean_username,
            is_active=True,
        )
        return [
            u for u in active_users
            if u.has_usable_password() and getattr(u, 'email', None)
        ]

    def send_mail(
        self,
        subject_template_name,
        email_template_name,
        context,
        from_email,
        to_email,
        html_email_template_name=None,
    ):
        """
        Send a password reset email with robust error logging so network/provider
        timeouts don't crash the web worker with an unhandled 500 server error.
        """
        subject = loader.render_to_string(subject_template_name, context)
        subject = "".join(subject.splitlines())
        body = loader.render_to_string(email_template_name, context)

        email_message = EmailMultiAlternatives(subject, body, from_email, [to_email])
        if html_email_template_name is not None:
            html_email = loader.render_to_string(html_email_template_name, context)
            email_message.attach_alternative(html_email, "text/html")

        masked_email = _mask_email(to_email)
        try:
            sent_count = email_message.send(fail_silently=False)
            logger.info("Password reset email sent to %s (sent_count=%s)", masked_email, sent_count)
        except Exception as exc:
            logger.error(
                "Failed to send password reset email to %s: %s",
                masked_email,
                exc.__class__.__name__,
                exc_info=True,
            )

    def save(
        self,
        domain_override=None,
        subject_template_name="registration/password_reset_subject.txt",
        email_template_name="registration/password_reset_email.html",
        use_https=False,
        token_generator=default_token_generator,
        from_email=None,
        request=None,
        html_email_template_name=None,
        extra_email_context=None,
    ):
        username = self.cleaned_data["username"]
        if not domain_override:
            current_site = get_current_site(request)
            site_name = current_site.name
            domain = current_site.domain
        else:
            site_name = domain = domain_override

        for user in self.get_users(username):
            user_email = getattr(user, 'email', '')
            if not user_email:
                continue
            context = {
                "email": user_email,
                "domain": domain,
                "site_name": site_name,
                "uid": urlsafe_base64_encode(force_bytes(user.pk)),
                "user": user,
                "token": token_generator.make_token(user),
                "protocol": "https" if use_https else "http",
                **(extra_email_context or {}),
            }
            self.send_mail(
                subject_template_name,
                email_template_name,
                context,
                from_email,
                user_email,
                html_email_template_name=html_email_template_name,
            )


class CustomSetPasswordForm(SetPasswordForm):
    """
    Custom set password form with styled password fields for the reset confirmation step.
    """
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        if "new_password1" in self.fields:
            self.fields["new_password1"].widget.attrs.update({
                "id": "id_new_password1",
                "placeholder": "••••••••",
                "autocomplete": "new-password",
                "required": True,
            })
        if "new_password2" in self.fields:
            self.fields["new_password2"].widget.attrs.update({
                "id": "id_new_password2",
                "placeholder": "••••••••",
                "autocomplete": "new-password",
                "required": True,
            })
