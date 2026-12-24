from django.urls import path

from apps.diagrams.views import (
    ClassDiagramDetailView,
    ClassDiagramListView,
    ClassroomStudentDiagramsView,
)

urlpatterns = [
    path("class-diagrams/", ClassDiagramListView.as_view(), name="class-diagrams"),
    path(
        "class-diagrams/<uuid:diagram_id>/",
        ClassDiagramDetailView.as_view(),
        name="class-diagram",
    ),
    path(
        "classroom/students/<int:user_id>/class-diagrams/",
        ClassroomStudentDiagramsView.as_view(),
        name="classroom-student-class-diagrams",
    ),
]
