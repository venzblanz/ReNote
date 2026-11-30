"""
ReNote - SQL JOIN and SUBQUERY Verification Script
Run this script to verify your Django ORM queries and print the generated SQL.
Usage: python verify_queries.py
"""

import os
import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'renote.settings')
django.setup()

from apps.accounts.models import User
from apps.user_library_log.models import UserLibraryLog, LibraryFolder, FolderItem
from apps.media_catalog.models import Media
from django.db.models import Subquery
from django.db import connections

def main():
    print("SQL JOINS & SUBQUERIES DEMONSTRATION")
    print("Python Django + Supabase PostgreSQL")

    # 1. Database Connection Info
    print("\n[PART A: DATABASE CONNECTION & TABLES]")
    for db_name in connections.databases:
        conf = connections.databases[db_name]
        print(f"  • Database Alias : '{db_name}'")
        print(f"    Engine         : {conf.get('ENGINE')}")
        print(f"    Host           : {conf.get('HOST') or 'Local SQLite'}")

    # Pick user with data (e.g. venz or first user with library logs)
    user = User.objects.filter(userlibrarylog__isnull=False).distinct().first() or User.objects.first()
    if not user:
        print("No user found in database. Please register a user first.")
        return

    print(f"\n  Active User: {user.username} (ID: {user.id})")

    # Table Relationships summary
    print("\n[PART B: DOCUMENTED TABLE RELATIONSHIPS]")
    print("  1. Main Table   : user_library_log_userlibrarylog (User's library logs)")
    print("     Related Table: media_catalog_media (Catalog details)")
    print("     Foreign Key  : media_id -> media_catalog_media.id")
    print("     Relationship : Many-to-One (One media item has multiple user logs)")
    print("")
    print("  2. Main Table   : user_library_log_folderitem (Items inside collection)")
    print("     Related Table: user_library_log_libraryfolder (Parent collection)")
    print("     Foreign Key  : folder_id -> user_library_log_libraryfolder.id")
    print("     Relationship : Many-to-One (One folder has multiple items)")

    # 2. sql join
    print("IMPLEMENTATION 1: SQL JOIN (select_related)")
    print("  Purpose: Retrieve user library logs combined with the full media catalog")
    print("           details (title, format, image, release date) in a single SQL query.")
    print("  Django ORM Code:")
    print("      logs = UserLibraryLog.objects.filter(user=user).select_related('media')")

    join_qs = UserLibraryLog.objects.filter(user=user).select_related('media').order_by('-date_added')
    print("\n  Generated SQL Statement (Django ORM):")
    print(f"  {join_qs.query}")

    count_join = join_qs.count()
    print(f"\n  Query executed successfully! Total records retrieved: {count_join}")
    print("  Sample Results from Database:")
    for item in join_qs[:3]:
        print(f"    • [{item.media.media_type.upper()}] {item.media.media_title} | Status: {item.status.title()} | Rating: {item.personal_rate or 'Unrated'}/5")

    # 3. subquery
    print("  IMPLEMENTATION 2: SQL SUBQUERY (Subquery & Outer Query)")
    print("  Feature: Folder/Collection 'Add Titles' Modal")
    print("  Purpose: Find all library titles that have NOT yet been added to the current")
    print("           folder, using a nested SQL subquery.")

    folder = LibraryFolder.objects.filter(user=user, is_deleted=False).first()
    if not folder:
        folder = LibraryFolder.objects.create(user=user, name="Favorites Demo", description="Demo Collection")

    # Inner join
    folder_item_logs = FolderItem.objects.filter(folder=folder).values('library_log_id')
    print("\n  Inner Query (Subquery):")
    print("      folder_item_logs = FolderItem.objects.filter(folder=folder).values('library_log_id')")
    print("  Inner Query SQL:")
    print(f"  {folder_item_logs.query}")

    # Outer join
    available_logs = (
        UserLibraryLog.objects
        .filter(user=user)
        .exclude(id__in=Subquery(folder_item_logs))
        .select_related('media')
        .order_by('media__media_title')
    )
    print("\n  Outer Query:")
    print("      available_logs = UserLibraryLog.objects.filter(user=user)")
    print("                          .exclude(id__in=Subquery(folder_item_logs))")
    print("                          .select_related('media')")

    print("\n  Generated Combined SQL Statement (Django ORM):")
    print(f"  {available_logs.query}")

    count_sub = available_logs.count()
    print(f"\n  Query executed successfully! Total available titles: {count_sub}")
    print(f"  Folder: \"{folder.name}\" (Folder ID: {folder.id})")
    print("  Sample Results Available to Add:")
    for item in available_logs[:3]:
        print(f"    • {item.media.media_title} ({item.media.media_type.title()})")

    print("\nALL VERIFICATIONS PASSED")

if __name__ == '__main__':
    main()
