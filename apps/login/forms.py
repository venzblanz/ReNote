import logging
from django import forms
from django.contrib.auth.forms import PasswordResetForm, SetPasswordForm
from django.core.mail import EmailMultiAlternatives
from django.template import loader

logger = logging.getLogger(__name__)


def _mask_email(email):
    """Mask email local-part before writing operational logs."""
    raw = str(email or '').strip()
    if '@' not in raw:
        return '***'
    local, domain = raw.split('@', 1)
    prefix = local[:1] if local else ''
    return f'{prefix}***@{domain}'


class CustomPasswordResetForm(PasswordResetForm):
    """
    Custom password reset form with styled email input matching renote's auth design.
    """
    email = forms.EmailField(
        label="Email address",
        max_length=254,
        widget=forms.EmailInput(
            attrs={
                "id": "id_email",
                "name": "email",
                "placeholder": "you@example.com",
                "autocomplete": "email",
                "required": True,
                "autofocus": True,
            }
        ),
    )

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
