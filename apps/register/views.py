from django.shortcuts import render, redirect
from django.contrib.auth import login
from django.contrib import messages
from renote.security import is_rate_limited
from .forms import RegisterForm

def register_view(request):
    if request.user.is_authenticated:
        return redirect('home:home')

    if request.method == 'POST':
        limited, _ = is_rate_limited(request, 'register_ip', limit=5, window_seconds=900, include_user=False)
        form = RegisterForm(request.POST)
        if limited:
            form.add_error(None, 'Too many registration attempts from your network. Please wait 15 minutes and try again.')
            return render(request, 'register/register.html', {'form': form}, status=429)
        if form.is_valid():
            user = form.save()
            login(request, user)
            request.session['show_onboarding_import'] = True
            messages.success(request, 'Account created successfully!')
            return redirect('home:home')
        else:
            messages.error(request, 'Please correct the errors indicated below.')
    else:
        form = RegisterForm()
    return render(request, 'register/register.html', {'form': form})

def terms_view(request):
    return render(request, 'register/terms.html')

def privacy_view(request):
    return render(request, 'register/privacy.html')
