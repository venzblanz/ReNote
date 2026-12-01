from django import forms
from django.contrib.auth.forms import UserCreationForm
from apps.accounts.models import User
from renote.security import normalize_and_validate_username

class RegisterForm(UserCreationForm):
    email = forms.EmailField(
        required=True,
        error_messages={
            'required': 'Please enter a valid email address.',
            'invalid': 'Please enter a valid email address.',
        }
    )
    terms = forms.BooleanField(
        required=True,
        error_messages={
            'required': 'You must agree to the Terms of Service and Privacy Policy to create an account.'
        }
    )

    class Meta:
        model = User
        fields = ['username', 'email', 'password1', 'password2']

    def clean_username(self):
        raw_username = self.cleaned_data.get('username', '')
        username = normalize_and_validate_username(raw_username)
        if User.objects.filter(username__iexact=username).exists():
            raise forms.ValidationError("This username is already taken. Please choose another.")
        return username

    def clean_email(self):
        email = self.cleaned_data.get('email', '').strip().lower()
        if not email:
            raise forms.ValidationError("Please enter an email address.")
        if User.objects.filter(email__iexact=email).exists():
            raise forms.ValidationError("An account with this email already exists. Please log in instead.")
        return email
